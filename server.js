const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const app = express();

app.set('trust proxy', 1);

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ✅ Bagong Main Panel URL
const MAIN_PANEL_URL = process.env.MAIN_PANEL_URL || "https://codex-license-api-zior.onrender.com";
const ADMIN_PASS = process.env.ADMIN_PASS || "CodexSquad101";

async function fetchWithRetry(url, options = {}, retries = 3, delay = 3000, timeoutMs = 15000) {
    for (let i = 0; i < retries; i++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            clearTimeout(timer);
            if ([502, 503, 504].includes(response.status) && i < retries - 1) {
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            return response;
        } catch (err) {
            clearTimeout(timer);
            if (i < retries - 1) {
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            throw err;
        }
    }
    throw new Error(`fetchWithRetry failed after ${retries} attempts`);
}

function normalizeHwid(h) {
    if (!h) return "";
    return String(h).trim().toLowerCase();
}

function resolveHwid(req, resellerKey) {
    let deviceHwid = req.query.hwid || (req.body && req.body.hwid);
    const n = normalizeHwid(deviceHwid);
    if (!deviceHwid || n === "" || n === "undefined" || n === "null") {
        const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || "unknown";
        deviceHwid = "WEB-" + crypto.createHash('sha256').update(`${ip}:${resellerKey || ""}`).digest('hex').substring(0, 16);
    }
    return deviceHwid;
}

async function verifyReseller(resellerKey, hwid) {
    const res = await fetchWithRetry(`${MAIN_PANEL_URL}/verify-reseller`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: resellerKey, hwid })
    });
    const data = await res.json();
    if (data.status !== "success") {
        return { ok: false, status: res.status, message: data.message || "Access Denied" };
    }
    return { ok: true, data };
}

// 1. VERIFY (para sa Lua script)
app.post('/verify', async (req, res) => {
    const { key, hwid } = req.body;
    if (!key || !hwid) return res.status(400).json({ status: "error", message: "Missing Data" });

    try {
        const response = await fetchWithRetry(`${MAIN_PANEL_URL}/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key, hwid })
        });
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        return res.status(500).json({ status: "error", message: "Main Panel is waking up. Please try again." });
    }
});

// 2. LIST (para sa reseller panel web)
app.get('/list', async (req, res) => {
    const resellerKey = req.query.password;
    const deviceHwid = resolveHwid(req, resellerKey);
    if (!resellerKey) return res.status(401).json({ status: "error", message: "Missing Key" });

    try {
        const verify = await verifyReseller(resellerKey, deviceHwid);
        if (!verify.ok) {
            return res.status(verify.status || 403).json({ status: "error", message: verify.message });
        }

        const response = await fetchWithRetry(`${MAIN_PANEL_URL}/list-reseller?resellerKey=${encodeURIComponent(resellerKey)}`);
        if (!response.ok) {
            return res.status(response.status).json({ status: "error", message: "Failed to fetch keys" });
        }
        const myKeys = await response.json();
        return res.json(myKeys);
    } catch (err) {
        console.error("List error:", err);
        return res.status(500).json({ status: "error", message: "Server Error" });
    }
});

// 3. GENERATE
app.get('/generate', async (req, res) => {
    const { password, duration, unit } = req.query;
    const hwid = resolveHwid(req, password);
    if (!password) return res.status(401).json({ status: "error", message: "Missing Key" });

    try {
        const verify = await verifyReseller(password, hwid);
        if (!verify.ok) {
            return res.status(verify.status || 403).json({ status: "error", message: verify.message });
        }

        const response = await fetchWithRetry(`${MAIN_PANEL_URL}/api/reseller-generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resellerKey: password, duration, unit })
        });
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        console.error("Generate error:", err);
        return res.status(500).json({ status: "error", message: "Server Error" });
    }
});

// 4. TOGGLE PAUSE
app.get('/toggle-pause', async (req, res) => {
    const { password, key } = req.query;
    const hwid = resolveHwid(req, password);
    if (!password || !key) return res.status(400).json({ status: "error", message: "Missing Data" });

    try {
        const verify = await verifyReseller(password, hwid);
        if (!verify.ok) {
            return res.status(verify.status || 403).json({ status: "error", message: verify.message });
        }

        const response = await fetchWithRetry(`${MAIN_PANEL_URL}/toggle-pause?password=${encodeURIComponent(ADMIN_PASS)}&key=${encodeURIComponent(key)}`);
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        console.error("Toggle-pause error:", err);
        return res.status(500).json({ status: "error", message: "Server Error" });
    }
});

// 5. DELETE
app.get('/delete', async (req, res) => {
    const { password, key } = req.query;
    const hwid = resolveHwid(req, password);
    if (!password || !key) return res.status(400).json({ status: "error", message: "Missing Data" });

    try {
        const verify = await verifyReseller(password, hwid);
        if (!verify.ok) {
            return res.status(verify.status || 403).json({ status: "error", message: verify.message });
        }

        const response = await fetchWithRetry(`${MAIN_PANEL_URL}/delete?password=${encodeURIComponent(ADMIN_PASS)}&key=${encodeURIComponent(key)}`);
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (err) {
        console.error("Delete error:", err);
        return res.status(500).json({ status: "error", message: "Server Error" });
    }
});

// 6. GET LATEST SCRIPT (base64)
app.post('/get-latest-script', async (req, res) => {
    const { key, hwid } = req.body;
    if (!key || !hwid) return res.status(400).json({ status: "error", message: "Missing Data" });

    try {
        const verifyRes = await fetchWithRetry(`${MAIN_PANEL_URL}/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key, hwid })
        });
        const verifyData = await verifyRes.json();
        if (verifyData.status !== "success") {
            return res.status(403).json({ status: "error", message: verifyData.message || "Invalid Key" });
        }

        const scriptPath = path.join(__dirname, 'latest_script.lua');
        if (!fs.existsSync(scriptPath)) {
            return res.status(500).json({ status: "error", message: "Script file not found on server." });
        }

        const scriptContent = fs.readFileSync(scriptPath, 'utf8');
        const base64Script = Buffer.from(scriptContent, 'utf8').toString('base64');
        return res.json({ status: "success", script: base64Script });
    } catch (err) {
        console.error("Get Script Error:", err);
        res.status(500).json({ status: "error", message: "Server Error" });
    }
});

// 7. HEALTH
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: Date.now() });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log(`🚀 Reseller Server running on port ${PORT}`));
