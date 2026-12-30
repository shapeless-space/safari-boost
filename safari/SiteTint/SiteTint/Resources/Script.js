function show(enabled, useSettingsInsteadOfPreferences) {
    if (useSettingsInsteadOfPreferences) {
        for (const element of document.querySelectorAll(".settings-name")) {
            element.textContent = "Safari Settings";
        }
    }

    document.body.classList.toggle("state-on", enabled === true);
    document.body.classList.toggle("state-off", enabled === false);
}

for (const button of document.querySelectorAll("button[data-command]")) {
    button.addEventListener("click", () => {
        webkit.messageHandlers.controller.postMessage(button.dataset.command);
    });
}
