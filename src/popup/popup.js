const executeButton = document.getElementById('execute-button');
const xpInput = document.getElementById('xp-input');
const bonusCheckbox = document.getElementById('bonus-checkbox');
const progressSection = document.getElementById('progress-section');
const progressText = document.getElementById('progress-text-span');
const progressBar = document.getElementById('progress-bar');
const expCounter = document.getElementById('exp-counter');
const reloadButton = document.getElementById('reload-button');
let jwt_key = null;
let targetXP = 0;
let isExecuting = false;
let completionTime;

function render(state, xp = 0) {
    isExecuting = state === 'running';
    const complete = state === 'complete';
    xpInput.disabled = bonusCheckbox.disabled = isExecuting;
    bonusCheckbox.parentElement.classList.toggle('disabled', isExecuting);
    executeButton.textContent = isExecuting ? 'Stop' : 'Start';
    executeButton.classList.toggle('stop', isExecuting);
    progressSection.classList.toggle('hidden', state === 'idle');
    progressSection.classList.toggle('complete', complete);
    if (state === 'idle') return;

    const percent = targetXP > 0 ? Math.min(100, Math.round(xp / targetXP * 100)) : 0;
    progressText.textContent = progressBar.style.width = `${percent}%`;
    expCounter.textContent = complete ? `${xp} XP earned` : `${xp} / ${targetXP} XP`;
    if (complete) checkReloadTab();
}

async function checkReloadTab() {
    reloadButton.disabled = true;
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true, url: 'https://www.duolingo.com/*'});
    reloadButton.disabled = !tab;
    reloadButton.title = tab ? '' : 'Switch to a Duolingo tab to reload it';
    return tab;
}

reloadButton.addEventListener('click', async () => {
    const tab = await checkReloadTab();
    if (tab) {
        try {
            await chrome.tabs.reload(tab.id);
        } catch {
            alert('Could not reload Duolingo. Try again.');
            return;
        }
        await chrome.storage.local.set({ dismissedCompletion: completionTime });
        window.close();
    }
});
document.getElementById('settings-link').addEventListener('click', () => chrome.runtime.openOptionsPage());

function startExecution() {
    if (!xpInput.reportValidity()) return;
    targetXP = xpInput.valueAsNumber;
    const totalLessons = Math.ceil(targetXP / 10);
    if (chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({
            'executionState': {
                targetXP: targetXP,
                totalLessons: totalLessons,
                isExecuting: true,
                timestamp: Date.now()
            }
        });
    }

    render('running', 0);

    chrome.runtime.sendMessage({ action: 'fetch_jwt' }, (fetchResponse) => {
        if (chrome.runtime.lastError || !fetchResponse?.jwt) {
            showError("Please sign in to Duolingo first.");
            return;
        }

        jwt_key = fetchResponse.jwt;
        chrome.runtime.sendMessage({
            action: 'execute_duolingo',
            lessons: totalLessons,
            jwt: jwt_key,
            enableBonus: bonusCheckbox.checked
        });
    });
}

function stopExecution() {
    chrome.runtime.sendMessage({ action: 'stop_execution' });
    chrome.storage.local.remove(['executionState', 'lastProgressUpdate']);
    render('idle');
}

function showError(errorMessage) {
    let friendlyMessage = errorMessage;

    if (errorMessage.includes("Content script error") || errorMessage.includes("No response from content script") || errorMessage.includes("Content script failed")) {
        friendlyMessage = "Could not connect to Duolingo. Reload the page and try again.";
    } else if (errorMessage.includes("No Duolingo tab found")) {
        friendlyMessage = "No Duolingo tab found. Open duolingo.com first.";
    } else if (errorMessage.includes("JWT token is missing")) {
        friendlyMessage = "Please sign in at duolingo.com first.";
    } else if (errorMessage.includes("timeout")) {
        friendlyMessage = "The request timed out. Check your connection and try again.";
    }

    alert(friendlyMessage);
    render('idle');
}

function displayUpdate(update, restoring = false) {
    if (!update) return;
    const { type, data, timestamp } = update;
    const complete = type === 'duolingo_completed';
    if (restoring && Date.now() - timestamp >= (complete ? 30 : 5) * 60000) return;
    if (complete) {
        completionTime = timestamp;
        render('complete', data.totalXP);
    } else if (type === 'duolingo_progress') {
        render('running', data.currentXP);
    } else if (type === 'duolingo_stopped') {
        render('idle');
    } else if (type === 'duolingo_error' && !restoring) {
        showError(`Error: ${data.errorText}`);
    }
}

async function initialize() {
    const { defaultXP, defaultBonus } = DEFAULT_SETTINGS;
    const defaults = { theme: 'light', defaultXP, defaultBonus, executionState: null, lastProgressUpdate: null, dismissedCompletion: null };
    const settings = await chrome.storage.local.get(defaults).catch(error => {
        console.error(error);
        return defaults;
    });
    document.documentElement.dataset.theme = settings.theme;
    xpInput.value = settings.defaultXP;
    bonusCheckbox.checked = settings.defaultBonus;
    let { executionState, lastProgressUpdate } = settings;
    targetXP = executionState?.targetXP ?? settings.defaultXP;
    if (lastProgressUpdate?.type === 'duolingo_completed' && lastProgressUpdate.timestamp === settings.dismissedCompletion) {
        lastProgressUpdate = null;
    }
    if (!executionState || lastProgressUpdate?.timestamp >= executionState.timestamp) {
        displayUpdate(lastProgressUpdate, true);
        if (isExecuting) xpInput.value = targetXP;
    }
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && isExecuting) displayUpdate(changes.lastProgressUpdate?.newValue);
    });
    xpInput.addEventListener('input', () => {
        if (xpInput.validity.valid) {
            chrome.storage.local.set({ defaultXP: xpInput.valueAsNumber }).catch(console.error);
        }
    });
    bonusCheckbox.addEventListener('change', () => {
        chrome.storage.local.set({ defaultBonus: bonusCheckbox.checked }).catch(console.error);
    });
    executeButton.addEventListener('click', () => isExecuting ? stopExecution() : startExecution());
}

initialize();
