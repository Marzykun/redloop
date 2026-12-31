const check = document.getElementById("check");
const state = document.getElementById("state");
const hint = document.getElementById("hint");
const statusBox = document.querySelector(".connection");

async function probe() {
  check.disabled = true;
  state.textContent = "Checking Redloop…";
  statusBox.dataset.state = "checking";
  hint.hidden = true;
  let timer;
  try {
    const linked = (await chrome.action.getBadgeText({})) === "ON";
    if (!linked) {
      const answer = await Promise.race([
        chrome.runtime.sendNativeMessage("com.marzykun.redloop", {
          type: "ping",
        }),
        new Promise((_, reject) => {
          timer = setTimeout(reject, 5000);
        }),
      ]);
      if (answer?.type !== "pong") throw new Error();
    }
    state.textContent = linked ? "A tab is linked" : "Redloop is ready";
    statusBox.dataset.state = "ready";
  } catch {
    state.textContent = "Waiting for Redloop";
    statusBox.dataset.state = "offline";
    hint.textContent =
      "Open Redloop and enable the browser connection in Extensions. If another browser has a tab linked, disconnect it first.";
    hint.hidden = false;
  } finally {
    clearTimeout(timer);
    check.disabled = false;
  }
}
chrome.commands.getAll().then((commands) => {
  const shortcut = commands.find(
    (item) => item.name === "_execute_action",
  )?.shortcut;
  if (!shortcut) return;
  document.querySelector("kbd").textContent = shortcut;
  document.getElementById("shortcut").hidden = false;
});
check.addEventListener("click", probe);
probe();
