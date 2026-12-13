const NOTIFICATION_ICON = chrome.runtime.getURL('src/assets/icons/128.png');

chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    if (notificationId.startsWith('chrome-extension://') && notificationId.includes('scheduled')) {
        if (buttonIndex === 0) { // Open Duolingo button
            chrome.tabs.create({ url: 'https://www.duolingo.com/learn' });
        } else if (buttonIndex === 1) { // Retry in 10 min button
            chrome.alarms.create('duolingo-schedule', {
                delayInMinutes: 10
            });
        }
        chrome.notifications.clear(notificationId);
    } else {
        if (buttonIndex === 0) { // Likely "Open Duolingo" button
            chrome.tabs.create({ url: 'https://www.duolingo.com/learn' });
        }
        chrome.notifications.clear(notificationId);
    }
});
