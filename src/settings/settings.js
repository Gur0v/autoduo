const elements = {
    themeToggle: document.getElementById('theme-toggle'),
    autoScheduleEnabled: document.getElementById('auto-schedule-enabled'),
    scheduleSettings: document.getElementById('schedule-settings'),
    scheduleTime: document.getElementById('schedule-time'),
    scheduleXP: document.getElementById('schedule-xp'),
    scheduleBonus: document.getElementById('schedule-bonus'),
    scheduleNotifications: document.getElementById('schedule-notifications'),
    executionDelay: document.getElementById('execution-delay'),
    scheduleStatus: document.getElementById('schedule-status'),
    statusMessage: document.getElementById('status-message')
};
const days = [...document.querySelectorAll('.day-btn')];
let statusTimer;
let saved;

async function initialize() {
    initializeTheme();
    elements.themeToggle.addEventListener('click', toggleTheme);
    const main = document.querySelector('main');
    main.inert = true;
    try {
        saved = await chrome.storage.local.get(DEFAULT_SETTINGS);
        populateSettings(saved);
    } catch {
        showStatus('Could not load preferences. Reload this page.', true);
        return;
    }
    main.inert = false;
    main.addEventListener('change', () => saveSettings());
    for (const day of days) {
        day.addEventListener('click', () => {
            if (day.classList.contains('active') && selectedDays().length === 1) {
                showStatus('Keep one day selected or turn off Schedule.', true);
                return;
            }
            day.setAttribute('aria-pressed', day.classList.toggle('active'));
            saveSettings();
        });
    }
    document.getElementById('reset-settings').addEventListener('click', () => {
        if (confirm('Reset popup and schedule preferences and turn off scheduling?')) {
            populateSettings(DEFAULT_SETTINGS);
            saveSettings(true);
        }
    });
}

function initializeTheme() {
    chrome.storage.local.get({ theme: 'light' }, ({ theme }) => applyTheme(theme));
}

function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';

    applyTheme(newTheme);

    if (chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ theme: newTheme });
    }
}

function applyTheme(theme) {
    if (theme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
        elements.themeToggle.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v2.5M12 20v2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M1.5 12H4M20 12h2.5M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/></svg>';
        elements.themeToggle.title = 'Switch to light mode';
    } else {
        document.documentElement.setAttribute('data-theme', 'light');
        elements.themeToggle.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
        elements.themeToggle.title = 'Switch to dark mode';
    }
}

function selectedDays() {
    return days.filter(day => day.classList.contains('active')).map(day => Number(day.dataset.day));
}

function populateSettings(settings) {
    elements.autoScheduleEnabled.checked = settings.autoScheduleEnabled;
    elements.scheduleTime.value = settings.scheduleTime;
    elements.scheduleXP.value = settings.scheduleXP;
    elements.scheduleBonus.checked = settings.scheduleBonus;
    elements.scheduleNotifications.checked = settings.scheduleNotifications;
    elements.executionDelay.value = settings.executionDelay;
    for (const day of days) {
        const active = validDays(settings.scheduleDays) && settings.scheduleDays.includes(Number(day.dataset.day));
        day.classList.toggle('active', active);
        day.setAttribute('aria-pressed', active);
    }
    updateScheduleStatus();
}

function updateScheduleStatus() {
    const enabled = elements.autoScheduleEnabled.checked;
    elements.scheduleSettings.classList.toggle('enabled', enabled);
    const selected = selectedDays();
    const time = elements.scheduleTime.value;
    if (!enabled || !validTime(time) || !selected.length) {
        elements.scheduleStatus.textContent = '';
        return;
    }
    const [hour, minute] = time.split(':').map(Number);
    const next = new Date();
    next.setHours(hour, minute, 0, 0);
    while (next <= Date.now() || !selected.includes(next.getDay())) {
        next.setDate(next.getDate() + 1);
    }
    const formatted = next.toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    elements.scheduleStatus.textContent = `Next run: approximately ${formatted}`;
}

async function saveSettings(reset = false) {
    updateScheduleStatus();
    const enabled = elements.autoScheduleEnabled.checked;
    const scheduleDays = selectedDays();
    if (enabled && !scheduleDays.length) return showStatus('Choose at least one day.', true);
    for (const key of ['scheduleTime', 'scheduleXP', 'executionDelay']) {
        if (!elements[key].checkValidity()) {
            elements[key].value = saved[key];
            updateScheduleStatus();
            return showStatus('Invalid value. Restored the saved value.', true);
        }
    }
    const settings = reset ? DEFAULT_SETTINGS : {
        autoScheduleEnabled: enabled,
        scheduleDays,
        scheduleTime: elements.scheduleTime.value,
        scheduleXP: elements.scheduleXP.valueAsNumber,
        scheduleBonus: elements.scheduleBonus.checked,
        scheduleNotifications: elements.scheduleNotifications.checked,
        executionDelay: elements.executionDelay.valueAsNumber
    };
    const reschedule = reset || scheduleChanged(saved, settings);
    try {
        await chrome.storage.local.set(settings);
        saved = settings;
    } catch {
        populateSettings(saved);
        return showStatus('Could not save preferences.', true);
    }
    try {
        if (reschedule) await chrome.runtime.sendMessage({ action: 'settings_updated', settings });
        showStatus(reset ? 'Defaults restored' : 'Saved');
    } catch {
        showStatus('Saved, but the schedule could not be refreshed.', true);
    }
}

function showStatus(message, error = false) {
    clearTimeout(statusTimer);
    elements.statusMessage.textContent = message;
    elements.statusMessage.classList.toggle('error', error);
    if (!error) statusTimer = setTimeout(() => { elements.statusMessage.textContent = ''; }, 1800);
}

initialize();
