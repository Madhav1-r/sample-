// --- Mock Backend Service ---

class MockBackend {
    constructor() {
        this.mesapData = [];
        this.endurData = [];
        this.settings = {
            autoSendEmails: false
        };
        this.initData();
    }

    initData() {
        // Generate mock data (persisted in memory for the session)
        const dates = Array.from({ length: 15 }, (_, i) => { // Increased for AI "history"
            const d = new Date();
            d.setDate(d.getDate() - (14 - i));
            return d.toISOString().split('T')[0];
        });

        // 1. Gas (Integrity Issue)
        dates.forEach((date, i) => {
            this.mesapData.push({
                id: `gas-${i}`,
                commodity: 'Gas',
                region: 'TTF',
                deliveryDate: date,
                value: i === 12 ? 0 : 45 + Math.random() * 5, // Error at index 12 (recent)
                source: 'MESAP',
                status: 'Raw'
            });
        });

        // 2. Power (Anomaly)
        dates.forEach((date, i) => {
            let val = 120 + Math.random() * 10;
            if (i === 13) val = 180; // Spike at index 13
            this.mesapData.push({
                id: `pwr-${i}`,
                commodity: 'Power',
                region: 'DE (German)',
                deliveryDate: date,
                value: val,
                source: 'MESAP',
                status: 'Raw'
            });
        });

        // 3. Oil (Clean)
        dates.forEach((date, i) => {
            this.mesapData.push({
                id: `oil-${i}`,
                commodity: 'Oil',
                region: 'Brent',
                deliveryDate: date,
                value: 80 + Math.random() * 2,
                source: 'MESAP',
                status: 'Raw'
            });
        });

        // 4. Arbitrage (Power FR)
        dates.forEach((date, i) => {
            this.mesapData.push({
                id: `pwr-fr-${i}`,
                commodity: 'Power',
                region: 'FR (France)',
                deliveryDate: date,
                value: 125 + Math.random() * 5,
                source: 'MESAP',
                status: 'Raw'
            });
        });

        // Mock Endur data
        this.endurData = this.mesapData.map(d => ({
            ...d,
            source: 'Endur',
            status: 'Settled',
            id: `endur-${d.id}`
        }));
    }

    getData(source) {
        return source === 'MESAP' ? this.mesapData : this.endurData;
    }

    updateSetting(key, value) {
        this.settings[key] = value;
    }

    getSettings() {
        return this.settings;
    }
}

// --- Validation Service ---

class ValidationService {
    constructor() {
        this.resolvedIds = new Set();
    }

    markResolved(originalId) {
        this.resolvedIds.add(originalId);
    }

    run(data) {
        const alerts = [];
        const isResolved = (id) => this.resolvedIds.has(id);

        // 1. Integrity
        data.forEach(item => {
            const alertId = `int-${item.id}`;
            if (!isResolved(alertId) && (item.value === 0 || item.value == null)) {
                alerts.push({
                    id: alertId,
                    originalId: item.id,
                    severity: 'High',
                    type: 'Integrity Check',
                    message: 'Zero or missing value detected',
                    commodity: item.commodity,
                    region: item.region,
                    value: item.value,
                    timestamp: item.deliveryDate,
                    actionType: 'email'
                });
            }
        });

        // 2. Anomaly (Simple Rule Based)
        const series = {};
        data.forEach(d => {
            const key = `${d.commodity}-${d.region}`;
            if (!series[key]) series[key] = [];
            series[key].push(d);
        });

        Object.keys(series).forEach(key => {
            const items = series[key];
            for (let i = 5; i < items.length; i++) {
                const current = items[i];
                const alertId = `anom-${current.id}`;
                if (isResolved(alertId)) continue;

                const slice = items.slice(i - 5, i);
                const avg = slice.reduce((sum, x) => sum + x.value, 0) / 5;
                if (avg === 0) continue;
                const diff = Math.abs(current.value - avg);
                const pctDiff = (diff / avg) * 100;

                if (pctDiff > 20) {
                    alerts.push({
                        id: alertId,
                        originalId: current.id,
                        severity: 'Medium',
                        type: 'Anomaly Detection',
                        message: `Price spiked > 20% vs 5-day MA (Avg: ${avg.toFixed(2)})`,
                        commodity: current.commodity,
                        region: current.region,
                        value: current.value.toFixed(2),
                        timestamp: current.deliveryDate,
                        actionType: 'email'
                    });
                }
            }
        });

        // 3. Arbitrage
        const dePower = data.filter(d => d.commodity === 'Power' && d.region === 'DE (German)');
        const frPower = data.filter(d => d.commodity === 'Power' && d.region === 'FR (France)');

        dePower.forEach(de => {
            const alertId = `arb-${de.id}`;
            if (isResolved(alertId)) return;

            const fr = frPower.find(f => f.deliveryDate === de.deliveryDate);
            if (fr) {
                const spread = Math.abs(de.value - fr.value);
                if (spread > 30) {
                    alerts.push({
                        id: alertId,
                        originalId: de.id,
                        severity: 'High',
                        type: 'Arbitrage Check',
                        message: `Spread DE-FR (${spread.toFixed(2)}) exceeds bounds`,
                        commodity: 'Power (Sprd)',
                        region: 'DE-FR',
                        value: `${de.value.toFixed(0)} vs ${fr.value.toFixed(0)}`,
                        timestamp: de.deliveryDate,
                        actionType: 'mapping'
                    });
                }
            }
        });

        return alerts;
    }
}

// --- AI Agent (Hybrid: Simulation + Real API) ---

class AIAgent {
    constructor(backend, validator) {
        this.backend = backend;
        this.validator = validator;
        this.isRunning = false;
    }

    log(msg, color = 'var(--text-main)') {
        const logEl = document.getElementById('aiLog');
        const line = document.createElement('div');
        line.innerHTML = `<span style="color:#a78bfa; margin-right:5px;">[AI]</span> <span style="color:${color}">${msg}</span>`;
        logEl.appendChild(line);
        logEl.scrollTop = logEl.scrollHeight;
    }

    setProgress(pct) {
        document.getElementById('aiProgress').style.width = `${pct}%`;
    }

    setStatus(status) {
        const el = document.getElementById('aiStatus');
        el.innerText = status;
        if (status === 'UPLOADING TO GEMINI') el.style.color = '#fbbf24';
        else el.style.color = 'var(--text-muted)';
    }

    setConfidence(val) {
        document.getElementById('aiConfidence').innerText = val;
    }

    async runAutopilot() {
        if (this.isRunning) return;
        this.isRunning = true;

        // UI Setup
        document.getElementById('aiConsole').classList.remove('hidden');
        document.getElementById('autoSendToggle').checked = true;
        backend.updateSetting('autoSendEmails', true);
        ui.showToast('AI Autopilot Engaged', 'info');

        // Check Mode
        const apiKey = document.getElementById('apiKeyInput').value.trim();
        const mode = apiKey ? 'REAL' : 'SIMULATION';
        const badge = document.getElementById('aiModelBadge');

        if (mode === 'REAL') {
            badge.innerText = '(Connected: Gemini 1.5 Flash)';
            badge.style.color = '#34d399';
            badge.style.opacity = '1';
            await this.runRealAI(apiKey);
        } else {
            badge.innerText = '(Simulated Mode)';
            badge.style.color = 'var(--text-muted)'; // reset
            await this.runSimulation();
        }

        this.isRunning = false;
    }

    // --- REAL AI LOGIC ---
    async runRealAI(apiKey) {
        this.log('Connecting to Google Gemini API...', '#fff');
        this.setStatus('CONNECTING');
        this.setProgress(10);

        try {
            // 1. Prepare Data
            const data = this.backend.getData('MESAP');
            const prompt = `
                Role: You are a Commodities Operations AI Agent.
                Task: Analyze the following Settlement Data JSON.
                Rules:
                1. Identify any item with 'value' equal to 0 (Integrity Error).
                2. Identify any item where 'value' deviates >20% from the average of its group (Anomaly).
                3. Return a STRICT JSON object with a list of 'anomalies'.
                4. For each anomaly, provide: 'id', 'type', 'confidence' (0.0-1.0), and 'reason'.
                
                Data: ${JSON.stringify(data.slice(0, 50))} 
            `;
            // Sliced to avoid potential token limits in demo, though Flash handles huge context.

            this.log(`Analyzed ${data.length} curves. Sending payload...`, '#8b949e');
            this.setStatus('UPLOADING TO GEMINI');
            this.setProgress(30);

            // 2. Call API (Direct Fetch)
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }]
                })
            });

            if (!response.ok) throw new Error(`API Error: ${response.status}`);

            this.setProgress(60);
            this.setStatus('PROCESSING LLM RESPONSE');
            this.log('Response received. Parsing AI insights...', '#34d399');

            const result = await response.json();
            const text = result.candidates[0].content.parts[0].text;

            // Extract JSON from Markdown block if present
            const jsonBlock = text.match(/```json\n([\s\S]*?)\n```/) || [null, text];
            const insights = JSON.parse(jsonBlock[1] || text);

            this.setProgress(80);
            this.setStatus('EXECUTING');
            this.log(`Gemini identified ${insights.anomalies?.length || 0} issues.`, '#fbbf24');

            // 3. Act
            if (insights.anomalies) {
                for (const issue of insights.anomalies) {
                    this.log(`> Resolving ${issue.id}: ${issue.reason}`);
                    await this.wait(500);
                    const confidencePct = (issue.confidence * 100).toFixed(1);
                    this.setConfidence(`${confidencePct}%`);
                    this.log(`  Confidence ${confidencePct}%. Auto-Correcting.`, '#34d399');

                    if (issue.id) {
                        // Map back to our internal alerts if possible, or just force resolve
                        actions.handleEmail(issue.id, true);
                    }
                }
            }

            this.setProgress(100);
            this.setStatus('COMPLETED');
            this.log('AI Logic Cycle Finished.', '#34d399');
            ui.renderDashboard();

        } catch (e) {
            this.log(`CRITICAL ERROR: ${e.message}`, '#ef4444');
            this.log('Falling back to Rule-Based Validation...', '#fbbf24');
            await this.wait(2000);
            await this.runSimulation(); // Fallback
        }
    }

    // --- LEGACY SIMULATION ---
    async runSimulation() {
        this.log('Initializing Agent v1.4 (Simulation)...', '#fff');
        this.setStatus('INITIALIZING');
        this.setProgress(5);
        await this.wait(800);

        this.setStatus('LEARNING');
        this.log('Ingesting historical data (30 days)...', '#8b949e');

        const commods = ['Power', 'Gas', 'Oil'];
        for (let i = 0; i < commods.length; i++) {
            const c = commods[i];
            this.log(`Training Model: ${c} Pattern Recognition...`);
            this.setProgress(10 + (i * 20));
            await this.wait(600);
            const volatility = (Math.random() * 2 + 0.5).toFixed(2);
            this.log(`> Model Converged. ${c} Volatility Index: ${volatility}`, '#34d399');
        }

        this.setProgress(70);
        this.setStatus('INFERENCING');
        this.setConfidence('98.4%');
        this.log('Running Inference on Today\'s Curves...', '#fff');
        await this.wait(1000);

        const data = this.backend.getData('MESAP');
        const alerts = this.validator.run(data);
        this.log(`Scan Complete. ${alerts.length} Anomalies Detected.`, '#fbbf24');

        await this.wait(800);
        this.setStatus('EXECUTING');
        this.setProgress(90);

        for (const alert of alerts) {
            this.log(`> resolving ${alert.id} (${alert.type})...`);
            await this.wait(400);
            const confidence = (Math.random() * 5 + 90).toFixed(1);
            this.log(`  Confidence ${confidence}%. Executing Auto-Correction.`, '#34d399');
            if (alert.actionType === 'email') actions.handleEmail(alert.id, true);
            else if (alert.actionType === 'mapping') {
                ui.showToast(`AI Auto-Mapped ${alert.id}`, 'success');
                this.validator.markResolved(alert.id);
            }
        }

        this.setProgress(100);
        this.setStatus('COMPLETED');
        this.log('All Settlement Tasks Completed. Dashboard Ready.', '#34d399');
        ui.renderDashboard();
    }

    wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// --- App Controller ---

const backend = new MockBackend();
const validator = new ValidationService();
const aiAgent = new AIAgent(backend, validator);
let chartInstance = null;

// --- UI Components ---

const ui = {
    showToast: (message, type = 'success') => {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.style.cssText = `
            background: rgba(22, 27, 34, 0.9);
            backdrop-filter: blur(10px);
            border: 1px solid var(--border);
            border-left: 4px solid ${type === 'success' ? 'var(--success)' : type === 'info' ? 'var(--primary)' : '#7c3aed'};
            padding: 1rem;
            margin-bottom: 0.5rem;
            border-radius: 4px;
            color: white;
            animation: slideInRight 0.3s ease-out;
            box-shadow: 0 4px 12px rgba(0,0,0,0.5);
            min-width: 250px;
        `;
        toast.innerHTML = `<div style="display:flex; align-items:center; gap:0.5rem">
            <i class="ti ti-${type === 'success' ? 'check' : type === 'info' ? 'info-circle' : 'robot'}"></i>
            <span>${message}</span>
        </div>`;

        container.appendChild(toast);
        setTimeout(() => {
            toast.style.animation = 'fadeOut 0.5s forwards';
            setTimeout(() => toast.remove(), 500);
        }, 3000);
    },

    renderDashboard: () => {
        const data = backend.getData('MESAP');
        const alerts = validator.run(data);

        // Metrics & Status
        document.getElementById('totalCurves').innerText = data.length;
        document.getElementById('activeAlerts').innerText = alerts.length;

        const indicator = document.getElementById('readinessIndicator');
        const text = document.getElementById('readinessText');
        const sub = document.getElementById('readinessSubtext');
        const card = document.getElementById('readinessCard');

        if (alerts.length === 0) {
            indicator.className = 'status-indicator green';
            text.innerText = 'Go for Settlement';
            sub.innerText = 'All validations passed.';
            card.classList.remove('not-ready');
            card.classList.add('ready');
        } else {
            indicator.className = 'status-indicator red';
            text.innerText = 'Not Ready';
            sub.innerText = `${alerts.length} Blocking Issues Detected`;
            card.classList.remove('ready');
            card.classList.add('not-ready');
        }

        ui.renderAlertTable(alerts);
        ui.renderChart(data);
    },

    renderAlertTable: (alerts) => {
        const tbody = document.getElementById('alertsTableBody');
        tbody.innerHTML = '';
        const activeFilter = document.querySelector('.filter-tabs .active')?.getAttribute('data-filter') || 'All';
        const filtered = activeFilter === 'All' ? alerts : alerts.filter(a => a.type === activeFilter);

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:2rem; color:var(--text-muted)">No alerts found.</td></tr>';
            return;
        }

        filtered.forEach(alert => {
            const tr = document.createElement('tr');
            let badgeClass = 'badge-low';
            if (alert.severity === 'High') badgeClass = 'badge-high';
            if (alert.severity === 'Medium') badgeClass = 'badge-medium';

            tr.innerHTML = `
                <td><span class="badge ${badgeClass}">${alert.severity}</span></td>
                <td>${alert.type}</td>
                <td>${alert.commodity}</td>
                <td>${alert.region}</td>
                <td>${alert.message}</td>
                <td>${alert.value} <br> <small style="color:var(--text-muted)">${alert.timestamp}</small></td>
                <td>
                    <div style="display:flex; gap:5px;">
                        <button class="btn btn-secondary" onclick="actions.handleEmail('${alert.id}')" title="Draft Vendor Email" style="padding: 0.4rem;">
                            <i class="ti ti-mail"></i>
                        </button>
                        <button class="btn btn-secondary" onclick="actions.handleMapping('${alert.id}')" title="Fix Mapping ID" style="padding: 0.4rem;">
                            <i class="ti ti-edit"></i>
                        </button>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    },

    renderChart: (data) => {
        const ctx = document.getElementById('priceChart').getContext('2d');
        const powerData = data.filter(d => d.commodity === 'Power' && d.region === 'DE (German)').map(d => d.value);
        const gasData = data.filter(d => d.commodity === 'Gas').map(d => d.value);
        const labels = data.filter(d => d.commodity === 'Gas').map(d => d.deliveryDate);

        if (chartInstance) chartInstance.destroy();

        chartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: 'Power (DE)',
                        data: powerData,
                        borderColor: '#58a6ff',
                        backgroundColor: 'rgba(88, 166, 255, 0.1)',
                        tension: 0.4
                    },
                    {
                        label: 'Gas (TTF)',
                        data: gasData,
                        borderColor: '#d29922',
                        backgroundColor: 'rgba(210, 153, 34, 0.1)',
                        tension: 0.4
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { labels: { color: '#c9d1d9' } } },
                scales: {
                    y: { grid: { color: '#30363d' }, ticks: { color: '#8b949e' } },
                    x: { grid: { color: '#30363d' }, ticks: { color: '#8b949e' } }
                }
            }
        });
    },

    renderDataGrid: (source) => {
        const table = document.getElementById('dataGridTable');
        const data = backend.getData(source);
        const thead = table.querySelector('thead');
        thead.innerHTML = `<tr><th>ID</th><th>Commodity</th><th>Region</th><th>Date</th><th>Value</th><th>Source</th><th>Status</th></tr>`;
        const tbody = table.querySelector('tbody');
        tbody.innerHTML = '';
        data.forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="font-family:monospace; color:var(--primary)">${item.id}</td>
                <td>${item.commodity}</td>
                <td>${item.region}</td>
                <td>${item.deliveryDate}</td>
                <td>${item.value?.toFixed(2)}</td>
                <td><span class="badge badge-low">${item.source}</span></td>
                <td>${item.status}</td>
            `;
            tbody.appendChild(tr);
        });
    }
};

// --- Actions Logic ---

const actions = {
    handleEmail: (alertId, isAi = false) => {
        const isAuto = backend.getSettings().autoSendEmails || isAi;

        if (isAuto) {
            ui.showToast(`Auto-Email sent for ${alertId}`, isAi ? 'info' : 'success');
            validator.markResolved(alertId);
            ui.renderDashboard();
        } else {
            const subject = "Correction Request";
            alert(`Email Draft Open:\n\nSubject: ${subject}\n\nTo: Vendor Support`);
            ui.showToast('Email sent successfully', 'success');
            validator.markResolved(alertId);
            ui.renderDashboard();
        }
    },

    handleMapping: (alertId) => {
        const newId = prompt("Enter Correct ID:", "ENDUR-FIX-001");
        if (newId) {
            ui.showToast(`Mapping updated to ${newId}`, 'success');
            validator.markResolved(alertId);
            ui.renderDashboard();
        }
    },

    exportCSV: () => {
        const data = backend.getData('MESAP');
        let csv = 'ID,Commodity,Region,Date,Value\n';
        data.forEach(row => { csv += `${row.id},${row.commodity},${row.region},${row.deliveryDate},${row.value}\n`; });
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `settlement_report_${new Date().getTime()}.csv`;
        a.click();
        ui.showToast('Report downloaded', 'success');
    },

    switchView: (viewName) => {
        document.getElementById('view-dashboard').classList.add('hidden');
        document.getElementById('view-data-grid').classList.add('hidden');
        document.querySelectorAll('nav a').forEach(el => el.classList.remove('active'));

        if (viewName === 'dashboard') {
            document.getElementById('view-dashboard').classList.remove('hidden');
            document.getElementById('nav-dashboard').classList.add('active');
            ui.renderDashboard();
        } else if (viewName === 'mesap') {
            document.getElementById('view-data-grid').classList.remove('hidden');
            document.getElementById('nav-mesap').classList.add('active');
            ui.renderDataGrid('MESAP');
        } else if (viewName === 'endur') {
            document.getElementById('view-data-grid').classList.remove('hidden');
            document.getElementById('nav-endur').classList.add('active');
            ui.renderDataGrid('Endur');
        }
    }
};

// --- Event Listeners ---

document.addEventListener('DOMContentLoaded', () => {
    ui.renderDashboard();
    document.getElementById('nav-dashboard').onclick = () => actions.switchView('dashboard');
    document.getElementById('nav-mesap').onclick = () => actions.switchView('mesap');
    document.getElementById('nav-endur').onclick = () => actions.switchView('endur');
    document.getElementById('exportBtn').onclick = () => actions.exportCSV();

    document.getElementById('refreshBtn').onclick = () => {
        backend.initData();
        validator.resolvedIds.clear();
        ui.renderDashboard();
        ui.showToast('Data Refreshed', 'info');
        document.getElementById('aiConsole').classList.add('hidden');
    };

    const toggle = document.getElementById('autoSendToggle');
    toggle.onchange = (e) => {
        backend.updateSetting('autoSendEmails', e.target.checked);
        ui.showToast(`Auto-Send Emails: ${e.target.checked ? 'ON' : 'OFF'}`, 'info');
    };

    const tabs = document.querySelectorAll('.filter-tabs .tab');
    tabs.forEach(tab => {
        tab.onclick = () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            ui.renderAlertTable(validator.run(backend.getData('MESAP')));
        };
    });

    // AI Activation
    document.getElementById('aiPilotBtn').onclick = () => aiAgent.runAutopilot();
});
