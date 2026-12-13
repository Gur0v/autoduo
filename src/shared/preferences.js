const DEFAULT_SETTINGS = {
    defaultXP: 10,
    defaultBonus: false,
    autoScheduleEnabled: false,
    scheduleTime: '12:00',
    scheduleXP: 10,
    scheduleBonus: false,
    scheduleDays: [0, 1, 2, 3, 4, 5, 6],
    scheduleNotifications: true,
    executionDelay: 4
};

function validDays(days) {
    return Array.isArray(days) && days.length > 0 && days.every(day => Number.isInteger(day) && day >= 0 && day <= 6);
}

function validTime(time) {
    return typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

function scheduleChanged(before, after) {
    return before.autoScheduleEnabled !== after.autoScheduleEnabled || (after.autoScheduleEnabled && (
        before.scheduleTime !== after.scheduleTime || String(before.scheduleDays) !== String(after.scheduleDays)
    ));
}
