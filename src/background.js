let jwtToken = null;
let isExecutionRunning = false;
let executionStopped = false;

// Constants
const NOTIFICATION_ICON = chrome.runtime.getURL('src/icons/duolingo128.png');

const CONTENT_SCRIPT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_EXECUTION_DELAY_SECONDS = 2;
const MIN_EXECUTION_DELAY_SECONDS = 1;
const MAX_EXECUTION_DELAY_SECONDS = 10;

// Load stored JWT token on startup
chrome.storage.local.get(['storedJWT'], (result) => {
    if (result.storedJWT) {
        jwtToken = result.storedJWT;
        console.log('Loaded stored JWT token');
    }
});

// Utility function to validate JWT token
async function isJWTValid(jwt) {
    if (!jwt) return false;
    
    try {
        // Decode JWT payload to check expiration
        const payload = JSON.parse(atob(jwt.split('.')[1]));
        const currentTime = Math.floor(Date.now() / 1000);
        
        // Check if token is expired (with 5 minute buffer)
        if (payload.exp && payload.exp < (currentTime + 300)) {
            console.log('JWT token is expired or will expire soon');
            return false;
        }
        
        // Test token with a simple API call
        const testResult = await duolingoFetchViaPage(
            `https://www.duolingo.com/2017-06-30/users/${payload.sub}?fields=id`,
            "GET",
            {
                "Authorization": `Bearer ${jwt}`,
                "Content-Type": "application/json"
            },
            undefined
        );
        
        return testResult && testResult.ok;
    } catch (error) {
        console.log('JWT validation failed:', error);
        return false;
    }
}

// Get or refresh JWT token
async function getValidJWT(forceRefresh = false) {
    // If we have a token and not forcing refresh, validate it first
    if (!forceRefresh && jwtToken) {
        const isValid = await isJWTValid(jwtToken);
        if (isValid) {
            console.log('Using existing valid JWT token');
            return jwtToken;
        } else {
            console.log('Stored JWT token is invalid, will refresh');
            jwtToken = null;
            chrome.storage.local.remove('storedJWT');
        }
    }
    
    // Try to get token from any open Duolingo tab
    return new Promise((resolve) => {
        chrome.tabs.query({ url: "*://www.duolingo.com/*" }, async (tabs) => {
            if (tabs.length === 0) {
                console.log('No Duolingo tabs found, opening Duolingo for JWT refresh');

                try {
                    // Open the page in the background so the popup stays open.
                    // The new tab remains available for the user to open and sign in.
                    await ensureDuolingoTab();
                    const refreshedJWT = await getValidJWT(true);
                    resolve(refreshedJWT);
                } catch (error) {
                    console.log('Failed to open Duolingo for JWT refresh:', error);
                    resolve(null);
                }
                return;
            }
            
            const tab = tabs[0];
            chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: () => {
                    try {
                        const jwt = document.cookie
                            .split(';')
                            .find(cookie => cookie.includes('jwt_token'))
                            ?.split('=')[1];
                        return jwt || null;
                    } catch (error) {
                        console.error("Error retrieving JWT:", error);
                        return null;
                    }
                }
            }, (results) => {
                if (results && results[0]?.result) {
                    jwtToken = results[0].result;
                    // Store token for future use
                    chrome.storage.local.set({ 'storedJWT': jwtToken });
                    console.log('JWT token refreshed and stored');
                    resolve(jwtToken);
                } else {
                    console.log('Failed to retrieve JWT from page');
                    resolve(null);
                }
            });
        });
    });
}

// Auto-create Duolingo tab if needed
async function ensureDuolingoTab(showToUser = false) {
    return new Promise((resolve) => {
        chrome.tabs.query({ url: "*://www.duolingo.com/*" }, (tabs) => {
            if (tabs.length > 0) {
                resolve(tabs[0]);
            } else {
                // Create new Duolingo tab
                chrome.tabs.create({ 
                    url: 'https://www.duolingo.com/learn',
                    active: showToUser
                }, (newTab) => {
                    // Wait a bit for the page to load
                    setTimeout(() => {
                        resolve(newTab);
                    }, 3000);
                });
            }
        });
    });
}
chrome.runtime.onInstalled.addListener(initializeSchedule);

// Handle Chrome startup (when browser restarts)
chrome.runtime.onStartup.addListener(() => {
    console.log('Chrome startup detected - reinitializing schedule');
    initializeSchedule();
});

function initializeSchedule() {
    chrome.storage.local.get([
        'autoScheduleEnabled', 
        'scheduleTime', 
        'scheduleXP', 
        'scheduleBonus', 
        'scheduleDays',
        'scheduleNotifications'
    ], (settings) => {
        if (settings.autoScheduleEnabled) {
            console.log('Auto-schedule enabled, setting up alarms...');
            
            // Check if we missed any scheduled runs
            checkMissedSchedules(settings);
            
            // Set up next schedule
            updateSchedule(settings);
        }
    });
}

function checkMissedSchedules(settings) {
    // Get last execution time
    chrome.storage.local.get(['lastScheduledExecution'], (data) => {
        const lastExecution = data.lastScheduledExecution || 0;
        const now = new Date();
        
        // Validate scheduleTime and provide default
        const scheduleTime = settings.scheduleTime || '09:00';
        const [hours, minutes] = scheduleTime.split(':').map(Number);
        
        // Validate parsed time
        if (isNaN(hours) || isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
            console.error('Invalid schedule time for missed check:', scheduleTime);
            return;
        }
        
        // Validate scheduleDays and provide default
        const scheduleDays = settings.scheduleDays || [1, 2, 3, 4, 5]; // Mon-Fri default
        
        // Check if we missed today's schedule
        const todaySchedule = new Date();
        todaySchedule.setHours(hours, minutes, 0, 0);
        
        // If today is a scheduled day and time has passed and we haven't run today
        if (scheduleDays.includes(now.getDay()) && 
            now > todaySchedule && 
            lastExecution < todaySchedule.getTime()) {
            
            console.log('Missed schedule detected for today');
            
            // Show notification about missed schedule
            if (settings.scheduleNotifications) {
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

// Auto-schedule management
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'duolingo-schedule') {
        handleScheduledExecution();
    }
});

// Handle notification button clicks
chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    if (notificationId.startsWith('chrome-extension://') && notificationId.includes('scheduled')) {
        // Handle scheduled execution notification buttons
        if (buttonIndex === 0) { // Open Duolingo button
            chrome.tabs.create({ url: 'https://www.duolingo.com/learn' });
        } else if (buttonIndex === 1) { // Retry in 10 min button
            chrome.alarms.create('duolingo-schedule', {
                delayInMinutes: 10
            });
        }
        chrome.notifications.clear(notificationId);
    } else {
        // Handle other notification types that might have "Open Duolingo" button
        if (buttonIndex === 0) { // Likely "Open Duolingo" button
            chrome.tabs.create({ url: 'https://www.duolingo.com/learn' });
        }
        chrome.notifications.clear(notificationId);
    }
});

function updateSchedule(settings) {
    // Clear existing alarm
    chrome.alarms.clear('duolingo-schedule');
    
    if (settings.autoScheduleEnabled) {
        const now = new Date();
        
        // Validate scheduleTime and provide default
        const scheduleTime = settings.scheduleTime || '09:00';
        const [hours, minutes] = scheduleTime.split(':').map(Number);
        
        // Validate parsed time
        if (isNaN(hours) || isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
            console.error('Invalid schedule time:', scheduleTime, 'Using default 09:00');
            return;
        }
        
        // Calculate next scheduled time
        const nextRun = new Date();
        nextRun.setHours(hours, minutes, 0, 0);
        
        // If time has passed today, schedule for tomorrow
        if (nextRun <= now) {
            nextRun.setDate(nextRun.getDate() + 1);
        }
        
        // Validate scheduleDays and provide default
        const scheduleDays = settings.scheduleDays || [1, 2, 3, 4, 5]; // Mon-Fri default
        
        // Find next valid day
        while (!scheduleDays.includes(nextRun.getDay())) {
            nextRun.setDate(nextRun.getDate() + 1);
        }
        
        // Create alarm
        chrome.alarms.create('duolingo-schedule', {
            when: nextRun.getTime()
        });
        
        console.log(`Auto-schedule set for: ${nextRun.toLocaleString()}`);
    }
}

async function handleScheduledExecution() {
    // Get current settings - include scheduleTime for proper rescheduling
    chrome.storage.local.get([
        'autoScheduleEnabled', 
        'scheduleTime', 
        'scheduleXP', 
        'scheduleBonus', 
        'scheduleDays', 
        'scheduleNotifications'
    ], async (settings) => {
        if (!settings.autoScheduleEnabled) {
            return;
        }
        
        const today = new Date().getDay();
        const scheduleDays = Array.isArray(settings.scheduleDays)
            ? settings.scheduleDays
            : [0, 1, 2, 3, 4, 5, 6];
        if (!scheduleDays.includes(today)) {
            // Re-schedule for next valid day
            updateSchedule(settings);
            return;
        }
        
        // Check if already running
        if (isExecutionRunning) {
            console.log('Scheduled execution skipped - already running');
            updateSchedule(settings);
            return;
        }
        
        const targetXP = settings.scheduleXP || 20;
        const enableBonus = settings.scheduleBonus || false;
        const totalLessons = Math.ceil(targetXP / 10);
        
        // Try to get valid JWT token
        let jwt = await getValidJWT();
        
        if (!jwt) {
            // Try to ensure we have a Duolingo tab and get JWT
            try {
                await ensureDuolingoTab();
                // Wait a bit more for login state to be available
                await new Promise(resolve => setTimeout(resolve, 2000));
                jwt = await getValidJWT();
            } catch (error) {
                console.log('Failed to create Duolingo tab:', error);
            }
        }
        
        if (!jwt) {
            // Still no JWT - show notification and retry later
            if (settings.scheduleNotifications) {
                chrome.notifications.create({
                    type: 'basic',
                    iconUrl: NOTIFICATION_ICON,
                    title: 'autoduo Schedule',
                    message: 'Please login to Duolingo website for scheduled execution',
                    buttons: [
                        { title: 'Open Duolingo' },
                        { title: 'Retry in 10 min' }
                    ]
                });
            }
            
            // Try again in 10 minutes
            chrome.alarms.create('duolingo-schedule', {
                delayInMinutes: 10
            });
            return;
        }
        
        // Save execution state
        chrome.storage.local.set({
            'executionState': {
                targetXP: targetXP,
                totalLessons: totalLessons,
                isExecuting: true,
                timestamp: Date.now(),
                scheduledRun: true
            }
        });
        
        // Show notification
        if (settings.scheduleNotifications) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: NOTIFICATION_ICON,
                title: 'autoduo Scheduled Run',
                message: `Starting scheduled execution for ${targetXP} XP...`
            });
        }
        
        // Start execution
        try {
            isExecutionRunning = true;
            executionStopped = false;
            
            console.log(`[SCHEDULED] Starting execution with ${totalLessons} lessons, JWT: ${jwt ? 'Available' : 'Missing'}`);
            
            const totalXP = await executeDuolingo(totalLessons, jwt, enableBonus);
            
            console.log(`[SCHEDULED] Execution completed with ${totalXP} XP`);
            
            isExecutionRunning = false;
            
            // Mark as executed and clear execution state
            chrome.storage.local.set({
                'lastScheduledExecution': Date.now()
            });
            chrome.storage.local.remove('executionState');
            
        } catch (error) {
            console.error('[SCHEDULED] Execution failed:', error);
            isExecutionRunning = false;
            chrome.storage.local.remove('executionState');
            
            // If JWT became invalid during execution, clear it
            if (error.message.includes('JWT') || error.message.includes('401')) {
                jwtToken = null;
                chrome.storage.local.remove('storedJWT');
            }
        }
        
        // Schedule next run
        updateSchedule(settings);
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "fetch_jwt") {
        // Try to get JWT from storage first, then from page if needed
        getValidJWT().then(jwt => {
            sendResponse({ jwt: jwt });
        }).catch(() => {
            sendResponse({ jwt: null });
        });
        return true;
    }

    if (message.action === "get_jwt") {
        sendResponse({ jwt: jwtToken || null });
    }
    
    if (message.action === "get_execution_status") {
        sendResponse({ 
            isRunning: isExecutionRunning,
            isStopped: executionStopped
        });
    }
    
    if (message.action === "execute_duolingo") {
        if (isExecutionRunning) {
            sendResponse({ error: "Execution already running" });
            return;
        }
        
        const lessons = message.lessons;
        const jwt = message.jwt;
        const enableBonus = message.enableBonus || false;
        
        console.log(`Starting Duolingo execution: ${lessons} lessons, bonus: ${enableBonus}`);
        
        isExecutionRunning = true;
        executionStopped = false;
        
        // Save execution state for popup synchronization
        chrome.storage.local.set({
            'executionState': {
                targetXP: lessons * 10, // Estimate target XP
                totalLessons: lessons,
                isExecuting: true,
                timestamp: Date.now()
            }
        });
        
        // Execute the Duolingo function in the background
        Duolingo(lessons, jwt, enableBonus)
            .then(totalXP => {
                if (totalXP > 0) {
                    console.log(`Duolingo execution completed with ${totalXP} XP`);
                } else {
                    console.warn('Duolingo execution ended with 0 XP; check the preceding API error');
                }
                isExecutionRunning = false;
                // Clear execution state
                chrome.storage.local.remove('executionState');
            })
            .catch(error => {
                console.error('Duolingo execution failed:', error);
                isExecutionRunning = false;
                // Clear execution state
                chrome.storage.local.remove('executionState');
            });
        
        sendResponse({ status: "started" });
        return true;
    }
    
    if (message.action === "stop_execution") {
        executionStopped = true;
        isExecutionRunning = false;
        // Clear execution state when stopped
        chrome.storage.local.remove('executionState');
        sendProgressUpdate('duolingo_stopped');
    }
    
    if (message.action === "settings_updated") {
        updateSchedule(message.settings);
        sendResponse({ status: "settings_updated" });
    }
});

async function duolingoFetchViaPage(url, method, headers, body) {
    return new Promise((resolve) => {
        chrome.tabs.query({ url: "*://www.duolingo.com/*" }, (tabs) => {
            const tabId = tabs[0]?.id;
            if (tabId === undefined) {
                resolve({ ok: false, error: "No Duolingo tab found" });
                return;
            }

            const endpoint = new URL(url).pathname
                .replace(/\/users\/[^/]+/, '/users/:id')
                .replace(/\/sessions\/[^/]+$/, '/sessions/:id');
            let settled = false;
            let timeout;
            const settle = (result) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                resolve(result);
            };

            timeout = setTimeout(() => {
                console.warn(`[Duolingo API] ${method} ${endpoint} timed out after ${CONTENT_SCRIPT_REQUEST_TIMEOUT_MS}ms`);
                settle({ ok: false, error: `Request timeout: ${method} ${endpoint}` });
            }, CONTENT_SCRIPT_REQUEST_TIMEOUT_MS);

            console.log(`[Duolingo API] ${method} ${endpoint} started in page context`);
            chrome.scripting.executeScript({
                target: { tabId },
                world: "MAIN",
                func: async (request) => {
                    const controller = new AbortController();
                    const abortTimer = setTimeout(() => controller.abort(), request.timeoutMs);
                    try {
                        const response = await fetch(request.url, {
                            method: request.method,
                            headers: request.headers,
                            body: request.body === undefined ? undefined : JSON.stringify(request.body),
                            credentials: "include",
                            signal: controller.signal
                        });
                        return {
                            ok: response.ok,
                            status: response.status,
                            headers: Array.from(response.headers.entries()),
                            body: await response.text()
                        };
                    } catch (error) {
                        return {
                            ok: false,
                            error: error.name === "AbortError"
                                ? "Request timed out"
                                : `${error.name}: ${error.message}`
                        };
                    } finally {
                        clearTimeout(abortTimer);
                    }
                },
                args: [{
                    url,
                    method,
                    headers,
                    body,
                    timeoutMs: CONTENT_SCRIPT_REQUEST_TIMEOUT_MS - 1000
                }]
            }, (results) => {
                const injectionError = chrome.runtime.lastError?.message;
                if (injectionError) {
                    console.error(`[Duolingo API] ${method} ${endpoint} page execution failed:`, injectionError);
                    settle({ ok: false, error: `Page request failed: ${injectionError}` });
                    return;
                }

                const response = results?.[0]?.result;
                if (!response) {
                    console.error(`[Duolingo API] ${method} ${endpoint} returned no result from page context`);
                    settle({ ok: false, error: `No response from page request: ${method} ${endpoint}` });
                    return;
                }

                if (response.ok) {
                    console.log(`[Duolingo API] ${method} ${endpoint} responded with HTTP ${response.status}`);
                } else {
                    console.error(`[Duolingo API] ${method} ${endpoint} failed:`, response.status || response.error);
                }
                settle(response);
            });
        });
    });
}

async function executeDuolingo(lessons, jwt, enableBonus) {
    try {
        const totalXP = await Duolingo(lessons, jwt, enableBonus);
        const { scheduleNotifications } = await chrome.storage.local.get('scheduleNotifications');
        if (scheduleNotifications !== false) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: NOTIFICATION_ICON,
                title: 'Scheduled Run Completed! 🎉',
                message: `Successfully earned ${totalXP} XP automatically!`
            });
        }
        return totalXP;
    } catch (error) {
        const { scheduleNotifications } = await chrome.storage.local.get('scheduleNotifications');
        if (scheduleNotifications !== false) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: NOTIFICATION_ICON,
                title: 'Scheduled Run Error',
                message: `Error: ${error.message}`
            });
        }
        throw error;
    }
}

async function Duolingo(LESSONS, DUOLINGO_JWT, ENABLE_BONUS = false) {
    try {
        if (!DUOLINGO_JWT) {
            sendProgressUpdate('duolingo_error', { errorText: "JWT token is missing" });
            isExecutionRunning = false;
            return 0;
        }

        // Browser headers
        const headers = {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${DUOLINGO_JWT}`,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9"
        };

        // Read the user ID from the JWT
        const jwtPayload = DUOLINGO_JWT.split(".")[1];
        const decodedPayload = JSON.parse(atob(jwtPayload));
        const sub = decodedPayload.sub;
        
        // Get the active course languages
        const userResult = await duolingoFetchViaPage(
            `https://www.duolingo.com/2017-06-30/users/${sub}?fields=fromLanguage,learningLanguage`,
            "GET",
            headers,
            undefined
        );
        
        if (!userResult || !userResult.ok) {
            const errorMsg = userResult?.error || `Failed to fetch user data (${userResult?.status || 'unknown'})`;
            sendProgressUpdate('duolingo_error', { errorText: errorMsg });
            isExecutionRunning = false;
            return 0;
        }
        const { fromLanguage, learningLanguage } = JSON.parse(userResult.body);
        
        let xp = 0;
        const executionSettings = await chrome.storage.local.get(['executionDelay']);
        const configuredDelay = Number(executionSettings.executionDelay);
        const executionDelaySeconds = Math.min(
            Math.max(
                Number.isFinite(configuredDelay)
                    ? configuredDelay
                    : DEFAULT_EXECUTION_DELAY_SECONDS,
                MIN_EXECUTION_DELAY_SECONDS
            ),
            MAX_EXECUTION_DELAY_SECONDS
        );

        for (let i = 0; i < LESSONS; i++) {
            // Check if execution was stopped
            if (executionStopped) {
                isExecutionRunning = false;
                return xp;
            }
            
            try {
                const sessionBody = {
                    challengeTypes: [
                        "assist", "characterIntro", "characterMatch", "characterPuzzle", "characterSelect", "characterTrace", "characterWrite", "completeReverseTranslation", "definition", "dialogue", "extendedMatch", "extendedListenMatch", "form", "freeResponse", "gapFill", "judge", "listen", "listenComplete", "listenMatch", "match", "name", "listenComprehension", "listenIsolation", "listenSpeak", "listenTap", "orderTapComplete", "partialListen", "partialReverseTranslate", "patternTapComplete", "radioBinary", "radioImageSelect", "radioListenMatch", "radioListenRecognize", "radioSelect", "readComprehension", "reverseAssist", "sameDifferent", "select", "selectPronunciation", "selectTranscription", "svgPuzzle", "syllableTap", "syllableListenTap", "speak", "tapCloze", "tapClozeTable", "tapComplete", "tapCompleteTable", "tapDescribe", "translate", "transliterate", "transliterationAssist", "typeCloze", "typeClozeTable", "typeComplete", "typeCompleteTable", "writeComprehension"
                    ],
                    fromLanguage,
                    isFinalLevel: false,
                    isV2: true,
                    juicy: true,
                    learningLanguage,
                    smartTipsVersion: 2,
                    type: "GLOBAL_PRACTICE",
                    enableBonusPoints: ENABLE_BONUS
                };
                
                const sessionResult = await duolingoFetchViaPage(
                    "https://www.duolingo.com/2017-06-30/sessions",
                    "POST",
                    headers,
                    sessionBody
                );
                
                if (!sessionResult || !sessionResult.ok) {
                    const errorMsg = sessionResult?.error || `Session creation failed (${sessionResult?.status || 'unknown'}): ${sessionResult?.body?.substring(0, 200) || 'no response'}`;
                    sendProgressUpdate('duolingo_error', { errorText: errorMsg });
                    isExecutionRunning = false;
                    return xp;
                }
                
                const session = JSON.parse(sessionResult.body);
                
                // --- PUT SESSION UPDATE ---
                // Keep the session response intact except for the fields below
                const putBody = {
                    ...session,
                    heartsLeft: 0,
                    startTime: Math.floor(Date.now() / 1000) - 60,
                    enableBonusPoints: ENABLE_BONUS,
                    endTime: Math.floor(Date.now() / 1000),
                    failed: false,
                    maxInLessonStreak: 9,
                    shouldLearnThings: true
                };
                
                const putResult = await duolingoFetchViaPage(
                    `https://www.duolingo.com/2017-06-30/sessions/${session.id}`,
                    "PUT",
                    headers,
                    putBody
                );
                
                if (!putResult || !putResult.ok) {
                    const errorMsg = putResult?.error || `Session update failed (${putResult?.status || 'unknown'}): ${putResult?.body?.substring(0, 200) || 'no response'}`;
                    sendProgressUpdate('duolingo_error', { errorText: errorMsg });
                    isExecutionRunning = false;
                    return xp;
                }
                
                const sessionResultObj = JSON.parse(putResult.body);
                const gainedXP = sessionResultObj.xpGain;
                xp += gainedXP;
                
                console.log(`Lesson ${i + 1}/${LESSONS} completed. Gained ${gainedXP} XP. Total: ${xp} XP`);
                
                // Send progress update AFTER completing the lesson
                sendProgressUpdate('duolingo_progress', { 
                    completed: i + 1, 
                    total: LESSONS,
                    currentXP: xp
                });
                
                console.log('Progress update sent for lesson', i + 1);
                
                // Add small delay to avoid rate limiting
                await new Promise(resolve => setTimeout(resolve, executionDelaySeconds * 1000));
                
            } catch (err) {
                sendProgressUpdate('duolingo_error', { errorText: `Exception in session creation: ${err.message}` });
                isExecutionRunning = false;
                return xp;
            }
        }

        console.log(`All lessons completed! Total XP gained: ${xp}`);
        sendProgressUpdate('duolingo_completed', { totalXP: xp });
        isExecutionRunning = false;
        return xp;
    } catch (error) {
        sendProgressUpdate('duolingo_error', { errorText: error.message });
        isExecutionRunning = false;
        return 0;
    }
}

// Helper function to send progress updates to the popup
function sendProgressUpdate(type, data) {
    // Send message to popup if it's open
    chrome.runtime.sendMessage({
        type: type,
        ...data
    }).catch((error) => {
        // Popup is likely closed, that's fine
    });
    
    // Also save to storage for popup to read when it opens
    chrome.storage.local.set({
        lastProgressUpdate: {
            type: type,
            data: data,
            timestamp: Date.now()
        }
    });
}
