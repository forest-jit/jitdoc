// popup.js

const dot = document.getElementById('dot');
const status = document.getElementById('status');
const btnRecord = document.getElementById('btn-record');
const btnExport = document.getElementById('btn-export');
const btnReset = document.getElementById('btn-reset');
const toast = document.getElementById('toast');

function setUI(state) {
    if (state === 'recording') {
        dot.className = 'dot recording';
        btnRecord.textContent = 'Stop';
        btnRecord.classList.add('stop');
        btnExport.disabled = true;
    } else if (state === 'done') {
        dot.className = 'dot done';
        btnRecord.textContent = 'Record';
        btnRecord.classList.remove('stop');
        btnExport.disabled = false;
    } else {
        dot.className = 'dot';
        btnRecord.textContent = 'Record';
        btnRecord.classList.remove('stop');
        btnExport.disabled = true;
    }
}

function showToast(msg, duration = 2000) {
    toast.textContent = msg;
    setTimeout(() => { toast.textContent = ''; }, duration);
}

// Load current state
chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
    if (res?.recording) {
        setUI('recording');
        status.textContent = `${res.stepCount} steps`;
    } else if (res?.stepsLength > 0) {
        setUI('done');
        status.textContent = `${res.stepCount} steps captured`;
    } else {
        setUI('ready');
        status.textContent = 'Ready';
    }
});

btnRecord.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
        if (res?.recording) {
            // Stop
            chrome.runtime.sendMessage({ type: 'STOP' }, () => {
                setUI('done');
                chrome.runtime.sendMessage({ type: 'GET_LOG' }, (r) => {
                    status.textContent = `${r.stepCount} steps captured`;
                });
            });
        } else {
            // Start
            chrome.runtime.sendMessage({ type: 'START' }, () => {
                setUI('recording');
                status.textContent = '0 steps';
            });
        }
    });
});

btnExport.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GET_LOG' }, (res) => {
        if (!res?.log) { showToast('Nothing to export'); return; }

        const log = res.log + `\n\n# ${res.stepCount} steps total`;

        navigator.clipboard.writeText(log).then(() => {
            showToast('Copied to clipboard!');
        }).catch(() => {
            // Fallback — download as txt file
            const blob = new Blob([log], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `clickdoc-${Date.now()}.txt`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('Downloaded as file');
        });
    });
});

btnReset.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP' }, () => {
        chrome.runtime.sendMessage({ type: 'START' }, () => {
            chrome.runtime.sendMessage({ type: 'STOP' }, () => {
                // Hack: start+stop to clear state
                chrome.runtime.sendMessage({ type: 'GET_STATE' });
            });
        });
    });
    // Just reset by clearing — reload popup
    chrome.runtime.sendMessage({ type: 'STOP' });
    setUI('ready');
    status.textContent = 'Ready';
    showToast('Reset');
});

// Poll step count while recording
setInterval(() => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
        if (res?.recording) {
            status.textContent = `${res.stepCount} steps`;
        }
    });
}, 1000);
