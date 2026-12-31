// One explicit user gesture grants one tab. No host list, content scripts,
// cookies, browser history or remote debugging. Leave on navigation.
let link = null;
const host = "com.marzykun.redloop";
const badge = (text, title) => {
  chrome.action.setBadgeBackgroundColor({
    color: text === "ON" ? "#237853" : "#a33c34",
  });
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title });
};
function closeLink() {
  const old = link;
  link = null;
  old?.port.disconnect();
  badge("", "Connect this tab to Redloop");
}

// This function is serialized into the isolated world. Only data is returned.
function extract(view, query, offset, origin) {
  if (location.origin !== origin || !document.body)
    return { error: "The linked page has changed." };
  const doc = document.body;
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  const parts = [];
  let size = 0;
  for (
    let node = walker.nextNode();
    node && size < 200000;
    node = walker.nextNode()
  ) {
    const p = node.parentElement;
    if (
      !p ||
      p.closest(
        'script,style,noscript,template,form,button,input,select,textarea,iframe,object,svg,[hidden],[inert],[aria-hidden="true"],[contenteditable],[role="textbox"]',
      )
    )
      continue;
    if (view === "headings" && !p.closest('h1,h2,h3,h4,h5,h6,[role="heading"]'))
      continue;
    if (
      !p.getClientRects().length ||
      (p.checkVisibility &&
        !p.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    )
      continue;
    const text = node.nodeValue
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 200000 - size);
    if (text) {
      parts.push(text);
      size += text.length + 1;
    }
  }
  const text = parts.join("\n");
  const start =
    view === "find"
      ? text.toLowerCase().indexOf(query.toLowerCase(), offset)
      : offset;
  if (start < 0) return { text: "No literal match in the linked page text." };
  const from = view === "find" ? Math.max(0, start - 240) : start;
  const end = Math.min(text.length, from + (view === "find" ? 1600 : 6000));
  return {
    text: text.slice(from, end) || "No visible text in this range.",
    offset: from,
    more: end < text.length ? end : null,
  };
}

chrome.action.onClicked.addListener((tab) => {
  const previous = link?.tabId;
  closeLink();
  if (previous === tab.id) return;
  if (!tab.id || !/^https?:\/\//i.test(tab.url || "")) {
    badge("!", "Choose a normal HTTP or HTTPS page.");
    return;
  }
  const origin = new URL(tab.url).origin;
  const port = chrome.runtime.connectNative(host);
  const current = { tabId: tab.id, origin, port };
  link = current;
  port.onDisconnect.addListener(() => {
    const failed = chrome.runtime.lastError;
    if (link !== current) return;
    link = null;
    badge(
      failed ? "!" : "",
      failed
        ? "Open Redloop and enable Extensions, then click again."
        : "Link closed. Click to reconnect.",
    );
  });
  port.onMessage.addListener(async (message) => {
    if (link !== current) return;
    if (message.type === "ready") {
      badge("ON", "Connected to " + origin + ". Click to disconnect.");
      return;
    }
    if (
      message.type !== "read" ||
      !["text", "headings", "find"].includes(message.view) ||
      typeof message.query !== "string" ||
      message.query.length > 180 ||
      !Number.isInteger(message.offset) ||
      message.offset < 0 ||
      message.offset > 200000
    )
      return;
    try {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: current.tabId },
        world: "ISOLATED",
        func: extract,
        args: [message.view, message.query, message.offset, origin],
      });
      if (link === current)
        port.postMessage({ type: "result", id: message.id, ...frame.result });
    } catch {
      if (link === current)
        port.postMessage({
          type: "result",
          id: message.id,
          error: "Tab unavailable. Click the extension to reconnect.",
        });
    }
  });
  port.postMessage({ type: "hello", origin });
});
chrome.tabs.onRemoved.addListener((id) => {
  if (link?.tabId === id) closeLink();
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (link?.tabId === id && (change.status === "loading" || change.url))
    closeLink();
});
