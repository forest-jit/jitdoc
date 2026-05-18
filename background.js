// background.js

let recording = false;
let steps = [];
let stepCount = 0;
let lastStepWasClick = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

    if (msg.type === 'GET_STATE') {
        sendResponse({ recording, stepCount, stepsLength: steps.length });
        return true;
    }

    if (msg.type === 'START') {
        recording = true;
        steps = [];
        stepCount = 0;
        lastStepWasClick = false;
        steps.push(`# ClickDoc — started ${new Date().toLocaleString()}`);
        broadcastToTabs({ type: 'RECORDING_STARTED' });
        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'STOP') {
        recording = false;
        broadcastToTabs({ type: 'RECORDING_STOPPED' });
        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'GET_LOG') {
        sendResponse({ log: steps.join('\n'), stepCount });
        return true;
    }

    if (msg.type === 'ADD_STEP') {
        if (!recording) { sendResponse({ ok: false }); return true; }
        const { kind, data } = msg;

        if (kind === 'navigate') {
            // Skip chrome-extension pages and auth redirects
            if (data.url.startsWith('chrome-extension://')) { sendResponse({ ok: true }); return true; }
            if (data.url.includes('accounts.google.com') && data.url.includes('signin')) { sendResponse({ ok: true }); return true; }

            // Deduplicate consecutive same-URL navigates
            const lastNav = steps.filter(s => s.startsWith('\n──')).pop();
            const cleanUrl = data.url.split('?')[0]; // strip query for comparison
            if (lastNav && lastNav.includes(cleanUrl)) { sendResponse({ ok: true }); return true; }

            steps.push(`\n── ${data.url}`);
            if (data.title) steps.push(`   "${data.title}"`);
            lastStepWasClick = false;
        }

        if (kind === 'click') {
            stepCount++;
            const pad = String(stepCount).padStart(2, '0');
            const tagStr = data.tag && data.tag !== 'none' ? ` (${data.tag})` : '';
            steps.push(`[${data.time}] Step ${pad}: Click "${data.text}"${tagStr}`);
            lastStepWasClick = true;
        }

        if (kind === 'type') {
            stepCount++;
            const pad = String(stepCount).padStart(2, '0');
            const fieldStr = data.field ? ` into "${data.field}"` : '';
            steps.push(`[${data.time}] Step ${pad}: Type "${data.value}"${fieldStr}`);
            lastStepWasClick = false;
        }

        sendResponse({ ok: true });
        return true;
    }

    if (msg.type === 'REPLACE_LAST_STEP') {
        if (!recording) { sendResponse({ ok: false }); return true; }
        // Find and replace the last click step with a better label
        for (let i = steps.length - 1; i >= 0; i--) {
            if (steps[i].includes('] Step') && steps[i].includes('Click')) {
                const pad = String(stepCount).padStart(2, '0');
                const tagStr = msg.data.tag && msg.data.tag !== 'none' ? ` (${msg.data.tag})` : '';
                steps[i] = `[${msg.data.time}] Step ${pad}: Click "${msg.data.text}"${tagStr}`;
                break;
            }
        }
        sendResponse({ ok: true });
        return true;
    }

    sendResponse({ ok: false });
    return true;
});

function broadcastToTabs(msg) {
    chrome.tabs.query({}, tabs => {
        for (const tab of tabs) {
            chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
        }
    });
}
