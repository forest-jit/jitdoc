// content.js — runs on every page, captures interactions

let active = false;
let typingBuffer = '';
let typingField = '';
let typingTimer = null;
let lastClickText = '';
let lastClickTime = 0;

function ts() {
    return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function send(msg) {
    try {
        chrome.runtime.sendMessage(msg, () => { void chrome.runtime.lastError; });
    } catch (e) {}
}

// ── Get best label by walking UP the tree ─────────────────────
// Strategy: collect all candidates while walking up, pick the best one.
// Prefers title/aria-label attributes over innerText (more intentional).
// Prefers shorter meaningful text over long concatenated text.
function getText(el) {
    if (!el) return '';

    const candidates = [];

    let current = el;
    for (let i = 0; i < 5; i++) {
        if (!current || current === document.body) break;

        // Attribute-based labels (most intentional, highest priority)
        const attrLabel = (
            current.getAttribute('aria-label') ||
            current.getAttribute('title') ||
            current.getAttribute('placeholder') ||
            current.getAttribute('alt')
        );
        if (attrLabel) {
            const clean = attrLabel.replace(/\s+/g, ' ').trim();
            if (clean.length > 0 && clean.length < 120) {
                candidates.push({ text: clean, level: i, fromAttr: true });
            }
        }

        // innerText — only if the element has direct meaningful text
        // (not a container that concatenates all its children)
        const inner = current.innerText?.trim();
        if (inner && inner.length > 0 && inner.length < 80) {
            // Prefer elements that are leaf-ish (few children or direct text)
            const childCount = current.children?.length || 0;
            if (childCount <= 3) {
                const clean = inner.replace(/\s+/g, ' ').trim();
                candidates.push({ text: clean, level: i, fromAttr: false });
            }
        }

        // Value (inputs)
        if (current.value && current.value.length < 80) {
            candidates.push({ text: current.value, level: i, fromAttr: true });
        }

        current = current.parentElement;
    }

    if (candidates.length === 0) return '';

    // Pick best candidate:
    // 1. Prefer attr-based over innerText
    // 2. Among attrs, prefer parent ones (more descriptive context)
    // 3. Among innerText, prefer the closest level (most specific)
    const attrCandidates = candidates.filter(c => c.fromAttr);
    const textCandidates = candidates.filter(c => !c.fromAttr);

    if (attrCandidates.length > 0) {
        // Among attr candidates, prefer higher up the tree (more context)
        // but not too long
        const sorted = attrCandidates.sort((a, b) => {
            // Prefer ones that look like labels (not too short, not too long)
            const aScore = a.text.length > 5 && a.text.length < 60 ? 1 : 0;
            const bScore = b.text.length > 5 && b.text.length < 60 ? 1 : 0;
            if (aScore !== bScore) return bScore - aScore;
            return a.level - b.level; // prefer closer to click
        });
        return sorted[0].text;
    }

    if (textCandidates.length > 0) {
        // Among text candidates, prefer the most specific (level 0 or 1)
        const sorted = textCandidates.sort((a, b) => a.level - b.level);
        return sorted[0].text;
    }

    return '';
}

function getFieldLabel(el) {
    if (!el) return '';
    const direct = (
        el.getAttribute('aria-label') ||
        el.getAttribute('placeholder') ||
        el.getAttribute('title') ||
        el.getAttribute('name')
    );
    if (direct) return direct.trim();
    if (el.id) {
        const label = document.querySelector(`label[for="${el.id}"]`);
        if (label) return label.innerText?.trim() || '';
    }
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl) return labelEl.innerText?.trim() || '';
    }
    return '';
}

function getTag(el) {
    if (!el) return '';
    const role = el.getAttribute('role');
    if (role && role !== 'none' && role !== 'presentation') return role;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'input') return 'input';
    if (tag === 'select') return 'dropdown';
    return '';
}

// ── Flush typed text ───────────────────────────────────────────
function flushTyping() {
    const val = typingBuffer.trim();
    if (!val) return;
    send({ type: 'ADD_STEP', kind: 'type', data: { time: ts(), value: val, field: typingField } });
    typingBuffer = '';
    typingField = '';
}

// ── Click handler ──────────────────────────────────────────────
function handleClick(e) {
    if (!active) return;
    flushTyping();

    const text = getText(e.target);
    const tag = getTag(e.target);
    if (!text) return;

    // Deduplicate: skip if this click text is contained in the last one
    // or vice versa (same click captured twice at different DOM levels)
    const now = Date.now();
    if (now - lastClickTime < 300) {
        if (lastClickText.includes(text) || text.includes(lastClickText)) {
            // Keep the more descriptive one
            if (text.length > lastClickText.length) {
                // Replace last step with this better one
                send({ type: 'REPLACE_LAST_STEP', kind: 'click', data: { time: ts(), text, tag } });
                lastClickText = text;
            }
            return;
        }
    }

    lastClickText = text;
    lastClickTime = now;
    send({ type: 'ADD_STEP', kind: 'click', data: { time: ts(), text, tag } });
}

// ── Input handler ──────────────────────────────────────────────
function handleInput(e) {
    if (!active) return;
    const el = e.target;
    const tag = el.tagName.toLowerCase();
    const isTypeable = tag === 'input' || tag === 'textarea' ||
        el.isContentEditable ||
        ['textbox', 'combobox', 'searchbox'].includes(el.getAttribute('role'));
    if (!isTypeable) return;
    typingBuffer = el.value || el.innerText || '';
    typingField = getFieldLabel(el) || '';
    clearTimeout(typingTimer);
    typingTimer = setTimeout(flushTyping, 1500);
}

function handleKeydown(e) {
    if (!active) return;
    if (e.key === 'Enter') { clearTimeout(typingTimer); flushTyping(); }
}

// ── Navigation ─────────────────────────────────────────────────
function reportNavigation() {
    send({ type: 'ADD_STEP', kind: 'navigate', data: { url: location.href, title: document.title } });
}

// ── Listen for messages from background ───────────────────────
chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'RECORDING_STARTED') { active = true; reportNavigation(); }
    if (msg.type === 'RECORDING_STOPPED') { active = false; clearTimeout(typingTimer); flushTyping(); }
});

try {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
        void chrome.runtime.lastError;
        if (res && res.recording) { active = true; reportNavigation(); }
    });
} catch (e) {}

document.addEventListener('mousedown', handleClick, true);
document.addEventListener('input', handleInput, true);
document.addEventListener('keydown', handleKeydown, true);
