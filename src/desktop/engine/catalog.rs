use super::{Engine, PROFILES, storage};
use crate::Result;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    time::Duration,
};

fn clean(value: &Value, limit: usize) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= limit && !s.chars().any(char::is_control))
}

fn parse_page(
    body: &Value,
    key: &str,
    models: &mut BTreeMap<String, Value>,
) -> Result<Option<String>> {
    let rows = body["data"]
        .as_array()
        .or_else(|| body["models"].as_array())
        .or_else(|| body.as_array())
        .ok_or("The provider did not return a list of models.")?;
    for row in rows {
        let Some(id) = clean(&row["id"], 200).or_else(|| clean(row, 200)) else {
            continue;
        };
        if id.contains(key) {
            continue;
        }
        let name = clean(&row["display_name"], 150)
            .or_else(|| clean(&row["name"], 150))
            .filter(|v| !v.contains(key) && *v != id);
        let tools = row["supports_tools"].as_bool().or_else(|| {
            row["supported_parameters"]
                .as_array()
                .filter(|values| !values.is_empty())
                .map(|values| values.iter().any(|v| v == "tools" || v == "tool_choice"))
        });
        let context = row["context_length"]
            .as_u64()
            .or_else(|| row["context_window"].as_u64());
        models.insert(
            id.to_owned(),
            json!({"id":id,"name":name,"tools":tools,"context":context,
            "implicitCache":row["supports_implicit_caching"].as_bool()}),
        );
        if models.len() > 8192 {
            return Err("The model list exceeds the local catalog limit.".into());
        }
    }
    if body["has_more"] == true {
        return clean(&body["last_id"], 200)
            .or_else(|| rows.last().and_then(|r| clean(&r["id"], 200)))
            .map(|s| Some(s.to_owned()))
            .ok_or_else(|| "Incomplete model catalog.".into());
    }
    Ok(None)
}

impl Engine {
    pub async fn catalog(&self, id: &str) -> Result<Vec<Value>> {
        let profile = PROFILES
            .iter()
            .find(|p| p.id == id)
            .ok_or("Unknown provider.")?;
        let key = storage::key(id).ok_or("No key detected. Set the provider key and refresh.")?;
        let url = reqwest::Url::parse(&format!("{}/models", profile.root))
            .map_err(|_| "Invalid provider address.")?;
        let mut models = BTreeMap::new();
        let mut seen = HashSet::new();
        let mut after: Option<String> = None;
        for _ in 0..32 {
            let mut page = url.clone();
            if let Some(cursor) = after.take() {
                page.query_pairs_mut().append_pair("after", &cursor);
            }
            let request = self
                .http
                .get(page)
                .bearer_auth(&key)
                .timeout(Duration::from_secs(18));
            let mut response = request
                .send()
                .await
                .map_err(|_| "Could not reach the model catalog.")?;
            if !response.status().is_success() {
                return Err(format!(
                    "Model list unavailable (HTTP {}).",
                    response.status().as_u16()
                ));
            }
            let mut data = Vec::new();
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|_| "Interrupted model catalog.")?
            {
                if data.len() + chunk.len() > 12 * 1024 * 1024 {
                    return Err("The catalog exceeds 12 MiB.".into());
                }
                data.extend_from_slice(&chunk);
            }
            let body =
                serde_json::from_slice(&data).map_err(|_| "Invalid model catalog response.")?;
            match parse_page(&body, &key, &mut models)? {
                Some(cursor) if seen.insert(cursor.clone()) => after = Some(cursor),
                Some(_) => return Err("Provider returned a repeated page.".into()),
                None if models.is_empty() => {
                    return Err("No accessible models were returned.".into());
                }
                None => return Ok(models.into_values().collect()),
            }
        }
        Err("Too many pages in the catalog.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalog_limits_metadata_and_keeps_all_usable_ids() {
        let mut models = BTreeMap::new();
        let body = json!({"data":[{"id":"b","display_name":"Example","context_window":131072,"supported_parameters":["tools"]},
            {"id":"a","name":"sensitive-sentinel","internal":"unused"},{"id":"a"},{"id":"bad\nid"},{"id":"sensitive-sentinel"}],
            "has_more":true,"last_id":"a","next":"https://invalid.example/ignore"});
        assert_eq!(
            parse_page(&body, "sentinel", &mut models)
                .unwrap()
                .as_deref(),
            Some("a")
        );
        assert_eq!(models.len(), 2);
        assert_eq!(models["b"]["tools"], true);
        assert_eq!(models["b"]["context"], 131072);
        assert!(!json!(models).to_string().contains("sentinel"));
    }
}
