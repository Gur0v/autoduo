importScripts('../shared/preferences.js', 'notifications.js', 'schedule.js');

let isExecutionRunning = false;
let executionStopped = false;

chrome.runtime.onInstalled.addListener(() => chrome.storage.local.remove('storedJWT'));

const CONTENT_SCRIPT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_EXECUTION_DELAY_SECONDS = DEFAULT_SETTINGS.executionDelay;
const MIN_EXECUTION_DELAY_SECONDS = 1;
const MAX_EXECUTION_DELAY_SECONDS = 10;

// Randomness keeps fabricated session data from looking machine-made
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// Pause but keep reacting to Stop
async function sleepWhileRunning(ms) {
    const end = Date.now() + ms;
    while (!executionStopped && Date.now() < end) {
        await new Promise(resolve => setTimeout(resolve, Math.min(1000, end - Date.now())));
    }
}

// Read the sign-in token from the signed-in page so it is never stale or stored on disk
async function getJWTFromPage() {
    const [tab] = await chrome.tabs.query({ url: "*://www.duolingo.com/*" });
    if (!tab) return null;

    const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.cookie.split(';').find(cookie => cookie.includes('jwt_token'))?.split('=')[1] || null
    });
    return result?.result || null;
}

async function getValidJWT() {
    let jwt = await getJWTFromPage();
    if (!jwt) {
        await ensureDuolingoTab();
        jwt = await getJWTFromPage();
    }
    return jwt;
}

async function ensureDuolingoTab(showToUser = false) {
    return new Promise((resolve) => {
        chrome.tabs.query({ url: "*://www.duolingo.com/*" }, (tabs) => {
            if (tabs.length > 0) {
                resolve(tabs[0]);
            } else {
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

async function handleScheduledExecution() {
    chrome.storage.local.get(DEFAULT_SETTINGS, async (settings) => {
        if (!settings.autoScheduleEnabled) {
            return;
        }

        const today = new Date().getDay();
        const scheduleDays = settings.scheduleDays ?? DEFAULT_SETTINGS.scheduleDays;
        if (!validDays(scheduleDays)) return;
        if (!scheduleDays.includes(today)) {
            // Re-schedule for next valid day
            updateSchedule(settings);
            return;
        }

        if (isExecutionRunning) {
            console.log('Scheduled execution skipped - already running');
            updateSchedule(settings);
            return;
        }

        const targetXP = settings.scheduleXP ?? DEFAULT_SETTINGS.scheduleXP;
        const enableBonus = settings.scheduleBonus || false;
        const totalLessons = Math.ceil(targetXP / 10);

        let jwt = await getValidJWT();

        if (!jwt) {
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
            if (settings.scheduleNotifications ?? DEFAULT_SETTINGS.scheduleNotifications) {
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

        chrome.storage.local.set({
            'executionState': {
                targetXP: targetXP,
                totalLessons: totalLessons,
                isExecuting: true,
                timestamp: Date.now(),
                scheduledRun: true
            }
        });

        if (settings.scheduleNotifications ?? DEFAULT_SETTINGS.scheduleNotifications) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: NOTIFICATION_ICON,
                title: 'autoduo Scheduled Run',
                message: `Starting scheduled execution for ${targetXP} XP...`
            });
        }

        try {
            isExecutionRunning = true;
            executionStopped = false;

            console.log(`[SCHEDULED] Starting execution with ${totalLessons} lessons, JWT: ${jwt ? 'Available' : 'Missing'}`);

            const totalXP = await executeDuolingo(totalLessons, jwt, enableBonus);
            if (totalXP != null) {
                chrome.storage.local.set({ lastScheduledExecution: Date.now() });
            }
        } catch (error) {
            console.error('[SCHEDULED] Execution failed:', error);
        } finally {
            isExecutionRunning = false;
            chrome.storage.local.remove('executionState');
        }

        // Do not overwrite changes made while the options page was open.
        const latest = await chrome.storage.local.get(DEFAULT_SETTINGS);
        if (!scheduleChanged(settings, latest)) updateSchedule(latest);
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "fetch_jwt") {
        getValidJWT().then(jwt => {
            sendResponse({ jwt: jwt });
        }).catch(() => {
            sendResponse({ jwt: null });
        });
        return true;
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

        chrome.storage.local.set({
            'executionState': {
                targetXP: lessons * 10, // Estimate target XP
                totalLessons: lessons,
                isExecuting: true,
                timestamp: Date.now()
            }
        });

        Duolingo(lessons, jwt, enableBonus)
            .then(totalXP => {
                if (totalXP != null && !executionStopped && totalXP > 0) {
                    console.log(`Duolingo execution completed with ${totalXP} XP`);
                } else {
                    console.warn('Run cancelled, failed or earned no XP');
                }
                isExecutionRunning = false;

                chrome.storage.local.remove('executionState');
            })
            .catch(error => {
                console.error('Duolingo execution failed:', error);
                isExecutionRunning = false;

                chrome.storage.local.remove('executionState');
            });

        sendResponse({ status: "started" });
        return true;
    }

    if (message.action === "stop_execution") {
        executionStopped = true;
        isExecutionRunning = false;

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

// Retry transient failures briefly and pick up a fresh token if one expires mid-run
async function apiRequest(url, method, headers, body) {
    for (let attempt = 0; ; attempt++) {
        const result = await duolingoFetchViaPage(url, method, headers, body);
        const status = result?.status;
        if (result?.ok || attempt === 2 || (status && status !== 401 && status !== 429 && status < 500)) return result;

        if (status === 401) {
            const jwt = await getJWTFromPage();
            if (!jwt) return result;
            headers.Authorization = `Bearer ${jwt}`;
        }
        await sleepWhileRunning(randInt(2000, 6000));
    }
}

async function executeDuolingo(lessons, jwt, enableBonus) {
    try {
        const totalXP = await Duolingo(lessons, jwt, enableBonus);
        if (executionStopped) return null;
        if (totalXP == null) throw new Error('Scheduled run did not complete');
        const { scheduleNotifications } = await chrome.storage.local.get('scheduleNotifications');
        if (scheduleNotifications !== false) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: NOTIFICATION_ICON,
                title: 'Scheduled Run Completed!',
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
    // Long paced runs outlive the MV3 idle timeout; a repeating alarm keeps the worker awake
    chrome.alarms.create('autoduo-keepalive', { periodInMinutes: 0.5 });
    try {
        if (!DUOLINGO_JWT) {
            sendProgressUpdate('duolingo_error', { errorText: "JWT token is missing" });
            isExecutionRunning = false;
            return null;
        }

        const headers = {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${DUOLINGO_JWT}`,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9"
        };

        const jwtPayload = DUOLINGO_JWT.split(".")[1];
        const decodedPayload = JSON.parse(atob(jwtPayload));
        const sub = decodedPayload.sub;

        const userResult = await apiRequest(
            `https://www.duolingo.com/2017-06-30/users/${sub}?fields=fromLanguage,learningLanguage`,
            "GET",
            headers,
            undefined
        );

        if (!userResult || !userResult.ok) {
            const errorMsg = userResult?.error || `Failed to fetch user data (${userResult?.status || 'unknown'})`;
            sendProgressUpdate('duolingo_error', { errorText: errorMsg });
            isExecutionRunning = false;
            return null;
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

        // Bigger runs trade claimed lesson length and frequency of breaks for wall time:
        // 10 XP ~ 1 min, 100 XP ~ 10 min, 1000 XP ~ 1 hour — slower than a burst, not hours.
        // shortcut: pacing is a heuristic, retune if the thresholds ever look too regular
        const pacingScale = LESSONS > 40 ? 0.4 : LESSONS > 20 ? 0.65 : 1;
        const breakEvery = randInt(20, 30);
        let lessonsSinceBreak = 0;

        // Warm-up, as if the user just opened the app
        await sleepWhileRunning(randInt(3, 12) * 1000);

        // Pre-roll durations so a lesson can wait out the next one without overlapping it
        const lessonDurations = Array.from({ length: LESSONS }, () => Math.round(randInt(45, 110) * pacingScale));

        for (let i = 0; i < LESSONS; i++) {
            if (executionStopped) {
                isExecutionRunning = false;
                return null;
            }

            try {
                const lessonSeconds = lessonDurations[i];
                const sessionBody = {
                    // Shuffled so no two runs request the types in the same order
                    challengeTypes: [
                        "assist", "characterIntro", "characterMatch", "characterPuzzle", "characterSelect", "characterTrace", "characterWrite", "completeReverseTranslation", "definition", "dialogue", "extendedMatch", "extendedListenMatch", "form", "freeResponse", "gapFill", "judge", "listen", "listenComplete", "listenMatch", "match", "name", "listenComprehension", "listenIsolation", "listenSpeak", "listenTap", "orderTapComplete", "partialListen", "partialReverseTranslate", "patternTapComplete", "radioBinary", "radioImageSelect", "radioListenMatch", "radioListenRecognize", "radioSelect", "readComprehension", "reverseAssist", "sameDifferent", "select", "selectPronunciation", "selectTranscription", "svgPuzzle", "syllableTap", "syllableListenTap", "speak", "tapCloze", "tapClozeTable", "tapComplete", "tapCompleteTable", "tapDescribe", "translate", "transliterate", "transliterationAssist", "typeCloze", "typeClozeTable", "typeComplete", "typeCompleteTable", "writeComprehension"
                    ].sort(() => Math.random() - 0.5),
                    fromLanguage,
                    isFinalLevel: false,
                    isV2: true,
                    juicy: true,
                    learningLanguage,
                    smartTipsVersion: 2,
                    type: "GLOBAL_PRACTICE",
                    enableBonusPoints: ENABLE_BONUS
                };

                const sessionResult = await apiRequest(
                    "https://www.duolingo.com/2017-06-30/sessions",
                    "POST",
                    headers,
                    sessionBody
                );

                if (!sessionResult || !sessionResult.ok) {
                    const errorMsg = sessionResult?.error || `Session creation failed (${sessionResult?.status || 'unknown'}): ${sessionResult?.body?.substring(0, 200) || 'no response'}`;
                    sendProgressUpdate('duolingo_error', { errorText: errorMsg });
                    isExecutionRunning = false;
                    return null;
                }

                const session = JSON.parse(sessionResult.body);

                // Keep the session response intact except for the fields below
                const putBody = {
                    ...session,
                    startTime: Math.floor(Date.now() / 1000) - lessonSeconds,
                    enableBonusPoints: ENABLE_BONUS,
                    endTime: Math.floor(Date.now() / 1000),
                    failed: false,
                    maxInLessonStreak: randInt(3, 9),
                    shouldLearnThings: true
                };

                const putResult = await apiRequest(
                    `https://www.duolingo.com/2017-06-30/sessions/${session.id}`,
                    "PUT",
                    headers,
                    putBody
                );

                if (!putResult || !putResult.ok) {
                    const errorMsg = putResult?.error || `Session update failed (${putResult?.status || 'unknown'}): ${putResult?.body?.substring(0, 200) || 'no response'}`;
                    sendProgressUpdate('duolingo_error', { errorText: errorMsg });
                    isExecutionRunning = false;
                    return null;
                }

                const sessionResultObj = JSON.parse(putResult.body);
                const gainedXP = sessionResultObj.xpGain || 0;
                xp += gainedXP;

                console.log(`Lesson ${i + 1}/${LESSONS} completed. Gained ${gainedXP} XP. Total: ${xp} XP`);

                sendProgressUpdate('duolingo_progress', {
                    completed: i + 1,
                    total: LESSONS,
                    currentXP: xp
                });

                console.log('Progress update sent for lesson', i + 1);

                // Wait out the next lesson's duration plus a jittered gap (and a rare longer
                // break) so sessions do not overlap or land on a fixed cadence
                if (i < LESSONS - 1) {
                    let gapMs = executionDelaySeconds * 1000 * (0.6 + Math.random() * 1.2);
                    if (++lessonsSinceBreak >= breakEvery) {
                        lessonsSinceBreak = 0;
                        gapMs += randInt(1, 3) * 60 * 1000; // step away for a minute or two
                    } else if (Math.random() < 0.15) {
                        gapMs += randInt(8000, 20000);
                    }
                    await sleepWhileRunning(lessonDurations[i + 1] * 1000 + Math.max(1000, gapMs));
                }

            } catch (err) {
                sendProgressUpdate('duolingo_error', { errorText: `Exception in session creation: ${err.message}` });
                isExecutionRunning = false;
                return null;
            }
        }

        if (executionStopped) return null;
        sendProgressUpdate('duolingo_completed', { totalXP: xp });
        isExecutionRunning = false;
        return xp;
    } catch (error) {
        sendProgressUpdate('duolingo_error', { errorText: error.message });
        isExecutionRunning = false;
        return null;
    } finally {
        chrome.alarms.clear('autoduo-keepalive');
    }
}

function sendProgressUpdate(type, data) {
    chrome.storage.local.set({ lastProgressUpdate: { type, data, timestamp: Date.now() } });
}
