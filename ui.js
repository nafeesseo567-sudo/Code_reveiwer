/**
 * CAREEM PRE-PR CODE AUDITOR
 * UI Controller — interactions, animations, keyboard shortcuts
 */

'use strict';

// ─── DOM References ──────────────────────────────────────────────────────────
const codeInput = document.getElementById('code-input');
const editorGutter = document.getElementById('editor-gutter');
const auditBtn = document.getElementById('audit-btn');
const clearBtn = document.getElementById('clear-btn');
const loadSampleBtn = document.getElementById('load-sample-btn');
const langSelect = document.getElementById('language-select');
const inputSection = document.getElementById('input-section');
const auditLoading = document.getElementById('audit-loading');
const resultsSection = document.getElementById('results-section');

// ─── State ───────────────────────────────────────────────────────────────────
let lastAuditResult = null;
let lastScore = null;
let lastMeta = null;

// ─── Init: Gemini key pre-fill + toggle label sync ───────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    // Pre-fill key input from localStorage (or show placeholder if using default)
    const storedKey = localStorage.getItem('careem_auditor_gemini_key');
    const keyInput = document.getElementById('gemini-key-input');
    if (storedKey && keyInput) keyInput.value = storedKey;

    // Toggle label sync
    const toggle = document.getElementById('gemini-toggle');
    const label = document.getElementById('gemini-toggle-label');
    if (toggle && label) {
        const sync = () => { label.textContent = toggle.checked ? 'AI ON' : 'AI OFF'; label.style.color = toggle.checked ? 'var(--violet)' : 'var(--text-3)'; };
        toggle.addEventListener('change', sync);
        sync();
    }
});

// ─── Line Numbers ────────────────────────────────────────────────────────────
function updateLineNumbers() {
    const lines = codeInput.value.split('\n').length;
    let html = '';
    for (let i = 1; i <= lines; i++) {
        html += i + '\n';
    }
    editorGutter.textContent = html;
}

codeInput.addEventListener('input', updateLineNumbers);
codeInput.addEventListener('scroll', () => {
    editorGutter.scrollTop = codeInput.scrollTop;
});
updateLineNumbers();

// ─── Tab Support in Textarea ─────────────────────────────────────────────────
codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
        e.preventDefault();
        const start = codeInput.selectionStart;
        const end = codeInput.selectionEnd;
        codeInput.value = codeInput.value.substring(0, start) + '  ' + codeInput.value.substring(end);
        codeInput.selectionStart = codeInput.selectionEnd = start + 2;
        updateLineNumbers();
    }
    // Ctrl+Enter to run audit
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runAudit();
    }
});

// ─── Clear ───────────────────────────────────────────────────────────────────
clearBtn.addEventListener('click', () => {
    codeInput.value = '';
    updateLineNumbers();
    codeInput.focus();
});

// ─── Load Sample ─────────────────────────────────────────────────────────────
const SAMPLE_CODE = `import java.util.*;
import javax.persistence.*;

@RestController
@RequestMapping("/api/rides")
public class RideController {

    private static Map<String, Object> rideCache = new HashMap<>();
    private static List<Ride> activeRides = new ArrayList<>();
    private static RideController instance;

    private RideRepository rideRepository = new RideRepository();
    private PaymentClient paymentClient = new PaymentClient();

    public static RideController getInstance() {
        if (instance == null) {
            instance = new RideController();
        }
        return instance;
    }

    @PostMapping("/book")
    public ResponseEntity<Ride> bookRide(@RequestBody RideRequest request) {
        // Validation inline
        if (request.getPickupLat() == 0 || request.getPickupLng() == 0) {
            throw new RuntimeException("Invalid coordinates");
        }
        if (request.getRideType() == null) {
            throw new RuntimeException("Ride type missing");
        }

        // Pricing logic in controller
        double baseFare;
        switch (request.getRideType()) {
            case "ECONOMY":
                baseFare = 10.0;
                break;
            case "PREMIUM":
                baseFare = 25.0;
                break;
            case "SHARED":
                baseFare = 7.0;
                break;
            default:
                baseFare = 10.0;
        }

        double distance = calculateDistance(
            request.getPickupLat(), request.getPickupLng(),
            request.getDropoffLat(), request.getDropoffLng()
        );
        double surgeMultiplier = getSurgeMultiplier();
        double totalFare = baseFare + (distance * 2.5 * surgeMultiplier);

        // Direct DB access in controller
        Ride ride = new Ride();
        ride.setFare(totalFare);
        ride.setStatus("BOOKED");
        ride.setType(request.getRideType());

        try {
            rideRepository.save(ride);
        } catch (Exception e) {
            // swallowed exception
        }

        rideCache.put(ride.getId(), ride);
        activeRides.add(ride);

        // Blocking payment call with no retry
        try {
            Future<PaymentResult> future = paymentClient.charge(totalFare);
            PaymentResult result = future.get(); // blocks indefinitely
        } catch (Exception e) {
            e.printStackTrace();
        }

        System.out.println("Ride booked: " + ride.getId());

        return ResponseEntity.ok(ride);
    }

    private double calculateDistance(double lat1, double lng1, double lat2, double lng2) {
        // Haversine formula
        double R = 6371;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                   Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) *
                   Math.sin(dLng/2) * Math.sin(dLng/2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        return R * c;
    }

    private double getSurgeMultiplier() {
        int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        if (hour >= 7 && hour <= 9) return 1.5;
        if (hour >= 17 && hour <= 19) return 1.8;
        if (hour >= 22 || hour <= 5) return 2.0;
        return 1.0;
    }

    @GetMapping("/{id}")
    public Ride getRide(@PathVariable String id) {
        if (rideCache.containsKey(id)) {
            return (Ride) rideCache.get(id);
        }
        return rideRepository.findById(id);
    }

    @DeleteMapping("/{id}")
    public void cancelRide(@PathVariable String id) {
        Ride ride = rideRepository.findById(id);
        ride.setStatus("CANCELLED");
        rideRepository.save(ride);
        rideCache.remove(id);
        activeRides.remove(ride);
        System.out.println("Ride cancelled: " + id);
    }
}`;

loadSampleBtn.addEventListener('click', () => {
    codeInput.value = SAMPLE_CODE;
    langSelect.value = 'java';
    document.getElementById('context-service').value = 'RideBookingService';
    document.getElementById('context-scale').value = '50,000 TPS';
    document.getElementById('context-tech').value = 'Spring Boot + MySQL + Redis';
    updateLineNumbers();
    codeInput.focus();
});

// ─── Run Audit ───────────────────────────────────────────────────────────────
async function runAudit() {
    const code = codeInput.value.trim();
    if (!code) {
        shakeElement(codeInput);
        return;
    }

    const options = {
        language: langSelect.value,
        optResource: document.getElementById('opt-resource').checked,
        optArch: document.getElementById('opt-arch').checked,
        optConcurrency: document.getElementById('opt-concurrency').checked,
        optExtensibility: document.getElementById('opt-extensibility').checked,
        optProduction: document.getElementById('opt-production').checked,
        service: document.getElementById('context-service').value,
        scale: document.getElementById('context-scale').value,
        tech: document.getElementById('context-tech').value,
    };

    const useAI = document.getElementById('gemini-toggle')?.checked ?? false;

    // Show loading
    inputSection.style.display = 'none';
    auditLoading.style.display = 'flex';
    resultsSection.style.display = 'none';

    // Show step 5 in loading card if AI is ON
    const step5El = document.getElementById('ls-5');
    if (step5El) step5El.style.display = useAI ? 'flex' : 'none';

    const steps = ['ls-1', 'ls-2', 'ls-3', 'ls-4'];
    let currentStep = 0;

    function markStepDone(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('active');
        el.classList.add('done');
        const icon = el.querySelector('.ls-icon');
        if (icon) { icon.classList.remove('active'); icon.classList.add('done'); icon.textContent = '✓'; }
    }

    function activateStep(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add('active');
        const icon = el.querySelector('.ls-icon');
        if (icon) icon.classList.add('active');
    }

    function advanceStep() {
        if (currentStep > 0) markStepDone(steps[currentStep - 1]);
        if (currentStep < steps.length) {
            activateStep(steps[currentStep]);
            currentStep++;
        }
    }

    // Helper: sleep
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    advanceStep(); // Step 1
    await sleep(400);
    advanceStep(); // Step 2
    await sleep(450);
    advanceStep(); // Step 3
    await sleep(500);
    advanceStep(); // Step 4

    // Run static audit
    const result = auditCode(code, options);
    result.meta._code = code;

    await sleep(400);
    markStepDone('ls-4');

    let allIssues = [...result.issues];

    // Step 5 — Gemini AI (if enabled)
    if (useAI) {
        await sleep(200);
        activateStep('ls-5');
        const geminiMsg = document.getElementById('gemini-loading-msg');
        if (geminiMsg) geminiMsg.style.display = 'block';

        try {
            const aiIssues = await runGeminiAnalysis(code, options);
            allIssues = [...result.issues, ...aiIssues];
        } catch (err) {
            // Show error inline but don't crash — static results still valid
            const errNote = document.createElement('div');
            errNote.className = 'gemini-error-note';
            errNote.textContent = '⚠ Gemini AI: ' + err.message;
            document.querySelector('.loading-card')?.appendChild(errNote);
            await sleep(2000);
            errNote.remove();
        }

        if (geminiMsg) geminiMsg.style.display = 'none';
        markStepDone('ls-5');
        await sleep(300);
    }

    const score = computeScore(allIssues);
    lastAuditResult = { ...result, issues: allIssues };
    lastScore = score;
    lastMeta = result.meta;

    await sleep(300);
    showResults(allIssues, score, result.meta);
}

// ─── Show Results ────────────────────────────────────────────────────────────
function showResults(issues, score, meta) {
    auditLoading.style.display = 'none';
    resultsSection.style.display = 'block';

    // Scroll to results
    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Populate score
    const scoreNum = parseFloat(score);
    document.getElementById('score-num').textContent = score;

    // Score label
    let label;
    if (scoreNum >= 8.5) label = 'Excellent — production-ready';
    else if (scoreNum >= 7) label = 'Good — minor improvements recommended';
    else if (scoreNum >= 5) label = 'Fair — needs structural attention';
    else if (scoreNum >= 3) label = 'Poor — significant refactoring required';
    else label = 'Critical — not safe for production merge';
    document.getElementById('score-label').textContent = label;

    // Animate ring
    const ring = document.getElementById('ring-fill');
    const circumference = 326.7;
    const offset = circumference - (scoreNum / 10) * circumference;
    ring.style.strokeDashoffset = offset;

    // Color ring based on score
    if (scoreNum >= 7) ring.style.stroke = 'var(--green)';
    else if (scoreNum >= 4) ring.style.stroke = 'var(--orange)';
    else ring.style.stroke = 'var(--red)';

    // Stats
    const criticals = issues.filter(i => i.severity === 'Critical').length;
    const majors = issues.filter(i => i.severity === 'Major').length;
    const suggests = issues.filter(i => i.severity === 'Suggestion').length;

    document.getElementById('score-stats').innerHTML = `
    <div class="stat-pill">
      <span class="stat-label">Critical</span>
      <span class="stat-val critical">${criticals}</span>
    </div>
    <div class="stat-pill">
      <span class="stat-label">Major</span>
      <span class="stat-val major">${majors}</span>
    </div>
    <div class="stat-pill">
      <span class="stat-label">Suggestions</span>
      <span class="stat-val suggest">${suggests}</span>
    </div>
    <div class="stat-pill">
      <span class="stat-label">Total Lines</span>
      <span class="stat-val">${meta.totalLines}</span>
    </div>
    <div class="stat-pill">
      <span class="stat-label">Language</span>
      <span class="stat-val" style="font-size:12px">${meta.lang}</span>
    </div>
  `;

    // Tab count
    document.getElementById('tc-tasklist').textContent = issues.length;

    // Render tabs
    document.getElementById('tasklist-output').innerHTML = renderTaskList(issues);
    document.getElementById('architecture-output').innerHTML = renderArchitectureSummary(issues, meta);
    document.getElementById('refactor-output').innerHTML = renderRefactorProposal(issues, meta);
    document.getElementById('finalreport-output').innerHTML = renderFinalReport(issues, score, meta);

    // Default tab
    switchTab('tasklist');
}

// ─── Tab Switching ───────────────────────────────────────────────────────────
function switchTab(tabId) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-content').forEach(el => {
        el.classList.toggle('hidden', el.id !== `tab-${tabId}`);
    });
}

// ─── Export ──────────────────────────────────────────────────────────────────
function exportMarkdown() {
    if (!lastAuditResult) return;
    const md = generateMarkdownReport(lastAuditResult.issues, lastScore, lastMeta);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-report-${new Date().toISOString().split('T')[0]}.md`;
    a.click();
    URL.revokeObjectURL(url);
}

function copyReport() {
    if (!lastAuditResult) return;
    const md = generateMarkdownReport(lastAuditResult.issues, lastScore, lastMeta);
    navigator.clipboard.writeText(md).then(() => {
        const btn = document.getElementById('copy-report-btn');
        const orig = btn.innerHTML;
        btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg> Copied!`;
        btn.style.borderColor = 'var(--green)';
        btn.style.color = 'var(--green)';
        setTimeout(() => {
            btn.innerHTML = orig;
            btn.style.borderColor = '';
            btn.style.color = '';
        }, 2000);
    });
}

// ─── Reset ───────────────────────────────────────────────────────────────────
function resetAudit() {
    resultsSection.style.display = 'none';
    inputSection.style.display = 'block';

    // Reset loading steps (including ls-5)
    ['ls-1', 'ls-2', 'ls-3', 'ls-4', 'ls-5'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('active', 'done');
        const icon = el.querySelector('.ls-icon');
        if (icon) { icon.classList.remove('active', 'done'); icon.className = 'ls-icon pending'; icon.textContent = '●'; }
    });

    codeInput.focus();
    document.getElementById('hero').scrollIntoView({ behavior: 'smooth' });
}

// ─── Shake Animation ─────────────────────────────────────────────────────────
function shakeElement(el) {
    el.style.animation = 'none';
    el.offsetHeight; // trigger reflow
    el.style.animation = 'shake .4s ease';
    setTimeout(() => el.style.animation = '', 400);
}

// Add shake keyframes
const shakeStyle = document.createElement('style');
shakeStyle.textContent = `
@keyframes shake {
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-6px); }
  40% { transform: translateX(6px); }
  60% { transform: translateX(-4px); }
  80% { transform: translateX(4px); }
}`;
document.head.appendChild(shakeStyle);

// ─── Expose globals ──────────────────────────────────────────────────────────
window.runAudit = runAudit;
window.switchTab = switchTab;
window.exportMarkdown = exportMarkdown;
window.copyReport = copyReport;
window.resetAudit = resetAudit;
