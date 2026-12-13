chrome.runtime.onInstalled.addListener(initializeSchedule);

chrome.runtime.onStartup.addListener(initializeSchedule);

function initializeSchedule() {
    chrome.storage.local.get(DEFAULT_SETTINGS, settings => {
        if (!settings.autoScheduleEnabled) return;
        checkMissedSchedules(settings);
        updateSchedule(settings);
    });
}

function checkMissedSchedules(settings) {
    chrome.storage.local.get(['lastScheduledExecution'], (data) => {
        const lastExecution = data.lastScheduledExecution || 0;
        const now = new Date();

        const scheduleTime = settings.scheduleTime ?? DEFAULT_SETTINGS.scheduleTime;
        if (!validTime(scheduleTime)) return;
        const [hours, minutes] = scheduleTime.split(':').map(Number);

        const scheduleDays = settings.scheduleDays ?? DEFAULT_SETTINGS.scheduleDays;
        if (!validDays(scheduleDays)) return;

        const todaySchedule = new Date();
        todaySchedule.setHours(hours, minutes, 0, 0);

        // If today is a scheduled day and time has passed and we haven't run today
        if (scheduleDays.includes(now.getDay()) &&
            now > todaySchedule &&
            lastExecution < todaySchedule.getTime()) {
            console.log('Missed schedule detected for today');

            if (settings.scheduleNotifications ?? DEFAULT_SETTINGS.scheduleNotifications) {
                chrome.notifications.create('missed-schedule', {
                    type: 'basic',
                    iconUrl: NOTIFICATION_ICON,
                    title: 'autoduo - Missed Schedule',
                    message: `Missed scheduled run at ${scheduleTime}. Open the autoduo popup to start a manual run.`
                });
            }
        }
    });
}

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'duolingo-schedule') {
        handleScheduledExecution();
    }
});

function updateSchedule(settings) {
    chrome.alarms.clear('duolingo-schedule');

    if (settings.autoScheduleEnabled) {
        const now = new Date();

        const scheduleTime = settings.scheduleTime ?? DEFAULT_SETTINGS.scheduleTime;
        if (!validTime(scheduleTime)) return;
        const [hours, minutes] = scheduleTime.split(':').map(Number);

        const nextRun = new Date();
        nextRun.setHours(hours, minutes, 0, 0);

        if (nextRun <= now) {
            nextRun.setDate(nextRun.getDate() + 1);
        }

        const scheduleDays = settings.scheduleDays ?? DEFAULT_SETTINGS.scheduleDays;
        if (!validDays(scheduleDays)) return;

        while (!scheduleDays.includes(nextRun.getDay())) {
            nextRun.setDate(nextRun.getDate() + 1);
        }

        // Fire a few minutes late on purpose so runs do not start on the same second daily
        const jitteredTime = nextRun.getTime() + randInt(0, 6 * 60 * 1000);
        chrome.alarms.create('duolingo-schedule', {
            when: jitteredTime
        });

        console.log(`Auto-schedule set for: ${new Date(jitteredTime).toLocaleString()}`);
    }
}
