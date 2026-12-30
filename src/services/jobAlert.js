// services/jobAlert.js
// Hämtar detaljer om ett misslyckat SQL Agent-jobb och bygger larmmejlet.
const sql = require('mssql');

const MAX_MESSAGE_LENGTH = 4000;

const escapeHtml = (text) => String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

// Felmeddelanden kan innehålla värden ur tabellerna. Personnummer ska aldrig mejlas.
const maskPersonalNumbers = (text) =>
    text.replace(/(?<!\d)(?:19|20)?\d{2}[01]\d[0-9]\d[-+]?\d{4}(?!\d)/g, '[dolt nummer]');

// run_duration lagras som talet HHMMSS, t.ex. 54354 = 5 h 43 min 54 s.
function formatRunDuration(value) {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    const h = Math.floor(n / 10000);
    const m = Math.floor(n / 100) % 100;
    const s = n % 100;
    return [h ? `${h} h` : '', h || m ? `${m} min` : '', `${s} s`].filter(Boolean).join(' ');
}

// Slår ihop upprepade rader, behåller ordningen och anger antalet.
function collapseRepeats(lines) {
    const counts = new Map();
    for (const line of lines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
        counts.set(line, (counts.get(line) || 0) + 1);
    }
    return [...counts].map(([line, n]) => (n > 1 ? `${line} (${n} gånger)` : line)).join('\n');
}

function cleanStepMessage(message) {
    const text = String(message || '').replace(/^Executed as user: [^\s]+?\.\s+/, '');
    return collapseRepeats(text.split(/(?<=\(Error \d+\)\.?)\s+/));
}

async function getSsisErrors(pool, executionId) {
    const result = await pool.request()
        .input('executionId', sql.BigInt, executionId)
        .query(`
            SELECT TOP 200 message
            FROM SSISDB.catalog.event_messages
            WHERE operation_id = @executionId AND message_type = 120
            ORDER BY event_message_id;
        `);
    return collapseRepeats(result.recordset.map(r => r.message));
}

// Jobbets slutrad (step_id 0) skrivs efter stegen. Stegen i samma körning ligger därför
// mellan den föregående slutraden och den här.
async function getFailedJobDetails(pool, job) {
    const result = await pool.request()
        .input('jobId', sql.UniqueIdentifier, job.job_id)
        .input('instanceId', sql.Int, job.instance_id)
        .query(`
            SELECT
                o.run_date, o.run_time, o.run_duration,
                s.step_id, s.step_name, s.message
            FROM msdb.dbo.sysjobhistory o
            OUTER APPLY (
                SELECT TOP 1 h.step_id, h.step_name, h.message
                FROM msdb.dbo.sysjobhistory h
                WHERE h.job_id = o.job_id
                  AND h.step_id > 0
                  AND h.run_status = 0
                  AND h.instance_id < o.instance_id
                  AND h.instance_id > ISNULL((
                        SELECT MAX(p.instance_id)
                        FROM msdb.dbo.sysjobhistory p
                        WHERE p.job_id = o.job_id AND p.step_id = 0 AND p.instance_id < o.instance_id), 0)
                ORDER BY h.instance_id DESC
            ) s
            WHERE o.job_id = @jobId AND o.instance_id = @instanceId;
        `);

    const row = result.recordset[0];
    if (!row) return {};

    const d = String(row.run_date);
    const t = String(row.run_time).padStart(6, '0');
    let message = cleanStepMessage(row.message);

    // SSIS-steg anger bara ett Execution ID. Själva felet finns i SSISDB.
    const executionId = /Execution ID:\s*(\d+)/i.exec(row.message || '')?.[1];
    if (executionId) {
        try {
            const ssisErrors = await getSsisErrors(pool, executionId);
            if (ssisErrors) message = `SSIS-körning ${executionId}:\n${ssisErrors}`;
        } catch (err) {
            console.warn(`[Jobblarm] Kunde inte läsa SSISDB för körning ${executionId}: ${err.message}`);
        }
    }

    message = maskPersonalNumbers(message);
    if (message.length > MAX_MESSAGE_LENGTH) {
        message = `${message.slice(0, MAX_MESSAGE_LENGTH)}\n… (avkortat, se jobbhistoriken)`;
    }

    return {
        step: row.step_id ? `${row.step_id} – ${row.step_name}` : null,
        startedAt: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`,
        duration: formatRunDuration(row.run_duration),
        message
    };
}

function buildJobAlertEmail({ serverName, environment, job, details = {} }) {
    const subject = `🚨 SQL Jobb-varning: ${job.JobName} har fallerat på ${serverName}`;
    const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
        body { 
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; 
            background-color: #f4f4f4; 
            margin: 0; 
            padding: 20px; 
            line-height: 1.6;
        }
        .container { 
            max-width: 700px; 
            margin: 0 auto; 
            background-color: #ffffff; 
            border-radius: 8px; 
            overflow: hidden; 
            box-shadow: 0 4px 12px rgba(0,0,0,0.15); 
        }
        .header { 
            background-color: #1565c0; /* Outlook visar inte färgtoningen */
            background: linear-gradient(135deg, #1e88e5 0%, #1565c0 100%);
            color: white; 
            padding: 30px 20px; 
            text-align: center; 
        }
        .logo {
            max-width: 200px;
            height: auto;
            margin-bottom: 15px;
        }
        .header h1 { 
            margin: 0; 
            font-size: 24px; 
            font-weight: 600;
        }
        .alert-badge {
            display: inline-block;
            background-color: #ff5252;
            color: white;
            padding: 6px 16px;
            border-radius: 20px;
            font-size: 14px;
            font-weight: bold;
            margin-top: 10px;
        }
        .content { 
            padding: 30px; 
        }
        .content h2 {
            color: #d32f2f;
            margin-top: 0;
            font-size: 22px;
            border-bottom: 2px solid #d32f2f;
            padding-bottom: 10px;
        }
        .info-box { 
            background-color: #f9f9f9; 
            border-left: 4px solid #1976d2; 
            padding: 20px; 
            margin: 20px 0; 
            border-radius: 4px;
        }
        .info-row { 
            margin: 10px 0; 
            display: flex;
            align-items: baseline;
        }
        .label { 
            font-weight: bold; 
            color: #333; 
            min-width: 190px;
            flex-shrink: 0;
        }
        .value { 
            color: #555; 
            word-break: break-word;
        }
        .error-section {
            margin: 25px 0;
        }
        .error-section h3 {
            color: #d32f2f;
            margin-bottom: 10px;
            font-size: 16px;
        }
        .error-message { 
            background-color: #fff3e0; 
            border: 2px solid #ff9800; 
            padding: 15px; 
            border-radius: 6px; 
            font-family: 'Courier New', monospace; 
            font-size: 13px; 
            color: #e65100; 
            white-space: pre-wrap; 
            word-wrap: break-word;
            max-height: 300px;
            overflow-y: auto;
        }
        .action-section {
            background-color: #e3f2fd;
            border-left: 4px solid #2196f3;
            padding: 20px;
            margin: 25px 0;
            border-radius: 4px;
        }
        .action-section h3 {
            color: #1565c0;
            margin-top: 0;
            font-size: 16px;
        }
        .action-section ol {
            margin: 10px 0;
            padding-left: 20px;
        }
        .action-section li {
            margin: 8px 0;
            color: #555;
        }
        .button-container {
            text-align: center;
            margin: 30px 0;
        }
        .button { 
            display: inline-block; 
            padding: 14px 32px; 
            background-color: #1565c0; /* Outlook visar inte färgtoningen */
            background: linear-gradient(135deg, #1e88e5 0%, #1565c0 100%);
            color: white !important; 
            text-decoration: none; 
            border-radius: 6px; 
            font-weight: 600;
            font-size: 15px;
            box-shadow: 0 2px 8px rgba(30, 136, 229, 0.3);
            transition: transform 0.2s;
        }
        .button:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 12px rgba(30, 136, 229, 0.4);
        }
        .footer { 
            background-color: #f5f5f5; 
            padding: 20px; 
            text-align: center; 
            font-size: 12px; 
            color: #777; 
            border-top: 1px solid #e0e0e0;
        }
        .footer p {
            margin: 5px 0;
        }
        .timestamp { 
            color: #999; 
            font-size: 11px; 
            font-style: italic;
        }
        .severity-high {
            color: #d32f2f;
            font-weight: bold;
        }
        @media only screen and (max-width: 600px) {
            .content { padding: 20px; }
            .info-row { flex-direction: column; }
            .label { min-width: auto; margin-bottom: 5px; }
            .button { padding: 12px 24px; font-size: 14px; }
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>SQL Server Monitoring System</h1>
            <div class="alert-badge">🚨 JOBB-VARNING</div>
        </div>
        
        <div class="content">
            <h2>Jobb har fallerat</h2>
            
            <div class="info-box">
                <div class="info-row">
                    <span class="label">🖥️ Server:</span>
                    <span class="value"><strong>${escapeHtml(serverName)}</strong></span>
                </div>
                <div class="info-row">
                    <span class="label">🌍 Miljö:</span>
                    <span class="value">${escapeHtml(environment || 'Okänd')}</span>
                </div>
                <div class="info-row">
                    <span class="label">📋 Jobbnamn:</span>
                    <span class="value">${escapeHtml(job.JobName)}</span>
                </div>
                <div class="info-row">
                    <span class="label">🔧 Steg som fallerade:</span>
                    <span class="value">${escapeHtml(details.step || 'Okänt steg')}</span>
                </div>
                <div class="info-row">
                    <span class="label">🕐 Tidpunkt:</span>
                    <span class="value">${escapeHtml(details.startedAt || 'Okänd')}</span>
                </div>
                <div class="info-row">
                    <span class="label">⏱️ Varaktighet:</span>
                    <span class="value">${escapeHtml(details.duration || 'Okänd')}</span>
                </div>
                <div class="info-row">
                    <span class="label">🆔 Instance ID:</span>
                    <span class="value">${job.instance_id}</span>
                </div>
            </div>
 
            <div class="error-section">
                <h3>❌ Felmeddelande:</h3>
                <div class="error-message">${escapeHtml(details.message || job.LastRunMessage || 'Inget felmeddelande tillgängligt').replace(/\n/g, '<br>')}</div>
            </div>
 
            <div class="action-section">
                <h3>📌 Rekommenderade åtgärder:</h3>
                <ol>
                    <li>Logga in i SQL Server Monitoring Dashboard via knappen nedan</li>
                    <li>Kontrollera fullständig jobbhistorik och steg-för-steg-detaljer</li>
                    <li>Granska felmeddelandet och eventuella tidigare liknande incidenter</li>
                    <li>Åtgärda problemet enligt dokumenterad lösning (om tillgänglig)</li>
                    <li>Kvittera felet i systemet när det är åtgärdat</li>
                </ol>
            </div>
 
            <div class="button-container">
                <a href="http://sllbi01:5173/server/${encodeURIComponent(serverName)}" class="button">
                    🔍 Visa i Monitor Dashboard
                </a>
            </div>
 
            <p style="color: #999; font-size: 12px; text-align: center; margin-top: 20px; font-style: italic;">
                Behöver du hjälp? Kontakta din DBA eller IT-support.
            </p>
        </div>
        
        <div class="footer">
            <p><strong>QL Monitor</strong> - SQL Server Monitoring System</p>
            <p>Detta är ett automatiskt meddelande. Svara inte på detta e-postmeddelande.</p>
            <p class="timestamp">Skickat: ${new Date().toLocaleString('sv-SE', { 
                year: 'numeric', 
                month: '2-digit', 
                day: '2-digit', 
                hour: '2-digit', 
                minute: '2-digit', 
                second: '2-digit' 
            })}</p>
        </div>
    </div>
</body>
</html>
`;
    return { subject, html };
}

module.exports = { getFailedJobDetails, buildJobAlertEmail };
