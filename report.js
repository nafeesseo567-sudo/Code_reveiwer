/**
 * CAREEM PRE-PR CODE AUDITOR
 * Report Generator — produces HTML for all 4 report tabs
 */

'use strict';

// ─── STEP 1: TASK_LIST.md ────────────────────────────────────────────────────
function renderTaskList(issues) {
    if (issues.length === 0) {
        return `<div class="refactor-note"><strong>✅ No issues found.</strong> The code appears clean across all audited dimensions. Consider verifying with integration and load tests.</div>`;
    }

    const sorted = [...issues].sort((a, b) => {
        const sev = { Critical: 0, Major: 1, Suggestion: 2 };
        return (sev[a.severity] ?? 3) - (sev[b.severity] ?? 3);
    });

    let html = '<div class="issues-grid">';
    for (const issue of sorted) {
        const sevClass = issue.severity === 'Critical' ? 'critical' : issue.severity === 'Major' ? 'major' : 'suggestion';
        const aiBadge = issue.fromAI ? '<span class="ai-badge">✨ AI</span>' : '';
        html += `
      <div class="issue-card sev-${sevClass}${issue.fromAI ? ' ai-issue' : ''}">
        <div class="issue-top">
          <span class="sev-badge ${sevClass}">${issue.severity}</span>
          ${aiBadge}
          <span class="issue-title">${esc(issue.title)}</span>
          <span class="risk-tag">${esc(issue.riskType)}</span>
        </div>
        <div class="issue-meta">
          <span class="meta-item"><strong>ID:</strong> ${esc(issue.id)}</span>
          <span class="meta-item"><strong>Location:</strong> ${esc(issue.location || '—')}</span>
        </div>
        <p class="issue-desc">${esc(issue.description)}</p>
        <div class="issue-impact"><strong>⚡ Impact at Scale:</strong> ${esc(issue.impact)}</div>
        <div class="issue-strategy"><strong>✅ Refactor Strategy:</strong> ${esc(issue.strategy)}</div>
      </div>`;
    }
    html += '</div>';
    return html;
}

// ─── STEP 2: ARCHITECTURE_SUMMARY.md ────────────────────────────────────────
function renderArchitectureSummary(issues, meta) {
    const archMetrics = computeArchMetrics(meta._code || '', issues);
    const pattern = detectPattern(meta._code || '');
    const score = computeScore(issues);

    const couplingColor = archMetrics.coupling === 'High' ? 'high' : archMetrics.coupling === 'Medium' ? 'medium' : 'low';
    const cohesionColor = archMetrics.cohesion === 'Low' ? 'high' : archMetrics.cohesion === 'Medium' ? 'medium' : 'low';

    const criticalCount = issues.filter(i => i.severity === 'Critical').length;
    const majorCount = issues.filter(i => i.severity === 'Major').length;

    let riskSummary = '';
    if (criticalCount > 0) {
        riskSummary = `<strong class="report-icon-red">HIGH RISK</strong> — ${criticalCount} critical issue(s) detected that will degrade or break the system under production load.`;
    } else if (majorCount > 2) {
        riskSummary = `<strong class="report-icon-orange">MODERATE RISK</strong> — Multiple major issues compound into technical debt that limits team velocity.`;
    } else {
        riskSummary = `<strong class="report-icon-green">LOW RISK</strong> — Minor improvements recommended. Architecture is fundamentally sound.`;
    }

    let html = `
    <div class="arch-grid">
      <div class="arch-card">
        <div class="arch-card-label">Design Pattern</div>
        <div class="arch-card-value" style="font-size:15px;color:var(--text-1)">${esc(pattern)}</div>
      </div>
      <div class="arch-card">
        <div class="arch-card-label">Coupling Score</div>
        <div class="arch-card-value ${couplingColor}">${archMetrics.coupling}</div>
        <div class="arch-card-desc">How interdependent are the components</div>
      </div>
      <div class="arch-card">
        <div class="arch-card-label">Cohesion Score</div>
        <div class="arch-card-value ${cohesionColor}">${archMetrics.cohesion}</div>
        <div class="arch-card-desc">How focused are class responsibilities</div>
      </div>
      <div class="arch-card">
        <div class="arch-card-label">Maintainability</div>
        <div class="arch-card-value score">${score}/10</div>
        <div class="arch-card-desc">Higher is better. <8 needs attention.</div>
      </div>
    </div>`;

    // Context section
    if (meta.service || meta.scale || meta.tech) {
        html += `
    <div class="arch-section">
      <div class="arch-section-title">Service Context</div>
      <div class="arch-prose">
        <ul>
          ${meta.service ? `<li><strong>Service:</strong> ${esc(meta.service)}</li>` : ''}
          ${meta.scale ? `<li><strong>Expected Scale:</strong> ${esc(meta.scale)}</li>` : ''}
          ${meta.tech ? `<li><strong>Tech Stack:</strong> ${esc(meta.tech)}</li>` : ''}
          <li><strong>Language Detected:</strong> ${esc(meta.lang)}</li>
          <li><strong>Total Lines:</strong> ${meta.totalLines}</li>
          <li><strong>Concurrent Context:</strong> ${meta.concurrent ? 'Yes — concurrency rules applied' : 'No — concurrency checks skipped for context-dependent rules'}</li>
          <li><strong>Observability Present:</strong> ${meta.hasMetrics ? 'Yes' : '<span style="color:var(--red)">No</span>'}</li>
        </ul>
      </div>
    </div>`;
    }

    // Scalability risk summary
    html += `
    <div class="arch-section">
      <div class="arch-section-title">Scalability Risk Summary</div>
      <div class="arch-prose">
        <p>${riskSummary}</p>
        <ul>`;

    const riskByDim = {};
    for (const issue of issues) {
        if (!riskByDim[issue.riskType]) riskByDim[issue.riskType] = [];
        riskByDim[issue.riskType].push(issue);
    }
    for (const [dim, dimIssues] of Object.entries(riskByDim)) {
        html += `<li><strong>${esc(dim)}:</strong> ${dimIssues.length} issue(s) — ${dimIssues.map(i => i.severity).join(', ')}</li>`;
    }

    html += `</ul></div></div>`;
    return html;
}

// ─── STEP 3: BEFORE / AFTER Refactor Diff ───────────────────────────────────
function renderRefactorProposal(issues, meta) {
    if (issues.length === 0) {
        return '<div class="refactor-note"><strong>✅ No refactoring needed.</strong> The code passes all structural checks.</div>';
    }

    let html = '';

    // Generate a refactor diff for each Critical + Major issue
    const significant = issues.filter(i => i.severity === 'Critical' || i.severity === 'Major');
    if (significant.length === 0) {
        return '<div class="refactor-note"><strong>💡 Only suggestions found.</strong> No structural refactoring required — consider the suggestions for incremental improvement.</div>';
    }

    for (const issue of significant) {
        const { before, after, explanation } = generateDiff(issue, meta);

        html += `
    <div class="diff-section">
      <div class="diff-section-title">${esc(issue.id)} — ${esc(issue.title)}</div>
      <div class="refactor-note"><strong>Why:</strong> ${esc(explanation)}</div>
      <div class="diff-cols">
        <div class="diff-panel before">
          <div class="diff-panel-header">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
            BEFORE (Anti-Pattern)
          </div>
          <pre>${esc(before)}</pre>
        </div>
        <div class="diff-panel after">
          <div class="diff-panel-header">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
            AFTER (Production-Ready)
          </div>
          <pre>${esc(after)}</pre>
        </div>
      </div>
    </div>`;
    }

    return html;
}

/**
 * Generate before/after code snippets per issue type.
 */
function generateDiff(issue, meta) {
    const ruleId = issue.id.split('-')[0]; // base rule id

    const diffs = {
        R001: {
            before: `// ❌ Unbounded static cache — grows forever
private static Map<String, RideData> rideCache = new HashMap<>();

public RideData getRide(String id) {
    if (!rideCache.containsKey(id)) {
        rideCache.put(id, fetchFromDB(id));
    }
    return rideCache.get(id);
}`,
            after: `// ✅ Bounded cache with TTL & max size
private final Cache<String, RideData> rideCache = Caffeine.newBuilder()
    .maximumSize(10_000)
    .expireAfterWrite(Duration.ofMinutes(5))
    .recordStats()
    .build();

public RideData getRide(String id) {
    return rideCache.get(id, this::fetchFromDB);
}`,
            explanation: 'Replace unbounded HashMap with Caffeine bounded cache. At 50K TPS, an unbounded cache will eat heap within minutes. Always set maximumSize() and expireAfterWrite().',
        },
        R002: {
            before: `// ❌ Static mutable state — shared across all requests
private static List<Ride> activeRides = new ArrayList<>();

public void addRide(Ride ride) {
    activeRides.add(ride);
}`,
            after: `// ✅ Request-scoped state via DI
@RequestScope
@Component
public class ActiveRideHolder {
    private final List<Ride> rides = new ArrayList<>();

    public void addRide(Ride ride) {
        rides.add(ride);
    }
}`,
            explanation: 'Static mutable fields create shared state across all concurrent requests. Use request-scoped beans to isolate state per request lifecycle.',
        },
        R003: {
            before: `// ❌ Resource not closed on exception path
FileInputStream fis = new FileInputStream(path);
BufferedReader reader = new BufferedReader(
    new InputStreamReader(fis));
String line = reader.readLine();
// exception here = FD leak`,
            after: `// ✅ Try-with-resources guarantees cleanup
try (var fis = new FileInputStream(path);
     var reader = new BufferedReader(
         new InputStreamReader(fis))) {
    String line = reader.readLine();
    // guaranteed close even on exception
}`,
            explanation: 'Every Closeable must be in try-with-resources. FD exhaustion from leaked resources is the #2 production incident cause after OOM.',
        },
        R004: {
            before: `// ❌ Blocking call ties up thread
Future<Payment> future = paymentService.charge(amount);
Payment result = future.get(); // blocks indefinitely`,
            after: `// ✅ Non-blocking composition with timeout
CompletableFuture<Payment> future = paymentService.chargeAsync(amount);
future.orTimeout(3, TimeUnit.SECONDS)
      .thenApply(this::processPayment)
      .exceptionally(this::handlePaymentFailure);`,
            explanation: 'Future.get() blocks the thread indefinitely. Use CompletableFuture with timeout and non-blocking composition to prevent thread pool exhaustion.',
        },
        A001: {
            before: `// ❌ God class — 400+ lines, multiple responsibilities
public class RideService {
    // Validation logic
    // Pricing calculation
    // Driver matching
    // Notification sending
    // Database operations
    // Payment processing
}`,
            after: `// ✅ Single Responsibility — one class, one job
public class RideOrchestrator {
    private final RideValidator validator;
    private final PricingEngine pricingEngine;
    private final DriverMatcher driverMatcher;
    private final NotificationService notifier;
    private final RideRepository repository;

    public Ride bookRide(RideRequest request) {
        validator.validate(request);
        Fare fare = pricingEngine.calculate(request);
        Driver driver = driverMatcher.findBest(request);
        Ride ride = repository.save(new Ride(request, fare, driver));
        notifier.notifyDriver(driver, ride);
        return ride;
    }
}`,
            explanation: 'Decompose God class into focused collaborators. Each answers "what is your ONE job?" The orchestrator coordinates but delegates. 5 developers can now work in parallel.',
        },
        A002: {
            before: `// ❌ Business logic inside controller
@PostMapping("/rides")
public ResponseEntity<Ride> bookRide(@RequestBody RideRequest req) {
    if (req.getPickup() == null) throw new BadRequestException("...");
    double distance = calculateDistance(req.getPickup(), req.getDropoff());
    double fare = distance * getSurgeMultiplier() * BASE_RATE;
    Ride ride = new Ride(req, fare);
    rideRepository.save(ride);
    return ResponseEntity.ok(ride);
}`,
            after: `// ✅ Controller is a thin adapter — delegates entirely
@PostMapping("/rides")
public ResponseEntity<RideResponse> bookRide(
        @Valid @RequestBody RideRequest req) {
    Ride ride = rideBookingService.book(req);
    return ResponseEntity.ok(RideMapper.toResponse(ride));
}

// Business logic lives in testable service:
@Service
public class RideBookingService {
    public Ride book(RideRequest req) {
        // all pricing, matching, validation here
    }
}`,
            explanation: 'Controllers must only translate HTTP ↔ Domain. Business rules in controllers cannot be reused across gRPC, Kafka consumers, or scheduled jobs.',
        },
        A003: {
            before: `// ❌ Hardcoded configuration
private static final String PAYMENT_URL = "https://api.payment.internal:8443";
private static final int MAX_RETRY = 3;
private static final int TIMEOUT = 5000;`,
            after: `// ✅ Externalized configuration
@ConfigurationProperties(prefix = "payment")
public class PaymentConfig {
    private String url;
    private int maxRetry = 3;
    private Duration timeout = Duration.ofSeconds(5);
    // getters, setters
}`,
            explanation: 'Externalize all configuration. Hardcoded values require redeployment to change. In incident response, you need to tune timeouts and retry counts without a code push.',
        },
        C001: {
            before: `// ❌ Unsafe lazy singleton — race condition
private static PricingEngine instance;

public static PricingEngine getInstance() {
    if (instance == null) {
        instance = new PricingEngine();
    }
    return instance;
}`,
            after: `// ✅ Thread-safe enum singleton (JVM guaranteed)
public enum PricingEngine {
    INSTANCE;

    public Fare calculate(RideRequest request) {
        // thread-safe by JVM spec
    }
}

// Or better — use Spring DI:
@Component
@Scope("singleton")
public class PricingEngine { }`,
            explanation: 'Manual singletons without volatile/synchronized have a race window. Enum singletons are thread-safe by JVM specification. In DI contexts, let the container manage lifecycle.',
        },
        C002: {
            before: `// ❌ HashMap in concurrent context — WILL corrupt
private Map<String, DriverLocation> driverLocations = new HashMap<>();

// called from multiple threads:
public void updateLocation(String driverId, Location loc) {
    driverLocations.put(driverId, new DriverLocation(loc));
}`,
            after: `// ✅ ConcurrentHashMap — safe for concurrent access
private final ConcurrentMap<String, DriverLocation> driverLocations =
    new ConcurrentHashMap<>();

public void updateLocation(String driverId, Location loc) {
    driverLocations.compute(driverId, (k, v) ->
        new DriverLocation(loc, Instant.now()));
}`,
            explanation: 'HashMap corrupts its internal structure under concurrent modification (infinite loop on resize in Java <8, data loss in Java 8+). Always use ConcurrentHashMap in threaded contexts.',
        },
        C003: {
            before: `// ❌ Unbounded thread pool — thread explosion
ExecutorService executor = Executors.newCachedThreadPool();
// or: Executors.newFixedThreadPool(100); // unbounded queue`,
            after: `// ✅ Bounded pool with rejection policy
ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
executor.setCorePoolSize(10);
executor.setMaxPoolSize(50);
executor.setQueueCapacity(100);
executor.setRejectedExecutionHandler(new CallerRunsPolicy());
executor.setThreadNamePrefix("ride-matcher-");
executor.initialize();`,
            explanation: 'newCachedThreadPool() creates unlimited threads (each costing ~1MB stack). newFixedThreadPool uses an unbounded LinkedBlockingQueue (OOM). Always bound both pool size AND queue.',
        },
        E001: {
            before: `// ❌ OCP violation — must modify for every new ride type
public double calculateFare(Ride ride) {
    switch (ride.getType()) {
        case "ECONOMY":   return ride.getDistance() * 1.0;
        case "PREMIUM":   return ride.getDistance() * 2.5;
        case "SHARED":    return ride.getDistance() * 0.7;
        // Adding DELIVERY requires modifying this class
    }
}`,
            after: `// ✅ Strategy Pattern — add new types without modification
public interface FareStrategy {
    double calculate(Ride ride);
}

@Component
public class FareCalculator {
    private final Map<String, FareStrategy> strategies;

    public FareCalculator(List<FareStrategy> strategyList) {
        this.strategies = strategyList.stream()
            .collect(toMap(FareStrategy::type, identity()));
    }

    public double calculate(Ride ride) {
        return strategies.get(ride.getType()).calculate(ride);
    }
}`,
            explanation: 'Strategy Pattern eliminates the switch. New ride types become new classes — zero modification to existing code. Deploy a new type without touching FareCalculator.',
        },
        E002: {
            before: `// ❌ Hard-wired dependency — cannot test or swap
public class RideService {
    private PaymentClient paymentClient = new PaymentClient();
    private RideRepository repo = new RideRepository();
}`,
            after: `// ✅ Constructor injection — testable and flexible
@Service
public class RideService {
    private final PaymentClient paymentClient;
    private final RideRepository repo;

    public RideService(PaymentClient paymentClient,
                       RideRepository repo) {
        this.paymentClient = paymentClient;
        this.repo = repo;
    }
}`,
            explanation: 'Constructor injection makes dependencies visible, testable, and swappable. Tests inject mocks; production injects real implementations. DI container handles wiring.',
        },
        E003: {
            before: `// ❌ 80-line method doing 5 things
public void processRide(RideRequest req) {
    // validate (15 lines)
    // calculate pricing (20 lines)
    // match driver (15 lines)
    // save to DB (10 lines)
    // send notifications (20 lines)
}`,
            after: `// ✅ Each step is a named, testable method
public void processRide(RideRequest req) {
    validate(req);
    Fare fare = calculateFare(req);
    Driver driver = matchDriver(req, fare);
    Ride ride = persistRide(req, fare, driver);
    notifyParties(ride);
}`,
            explanation: 'Extract Method: each step gets a descriptive name that documents intent. Each method is independently testable. Merge conflicts drop 80% when methods are small and focused.',
        },
        P001: {
            before: `// ❌ Swallowed exception — failure is invisible
try {
    paymentGateway.charge(ride.getFare());
} catch (PaymentException e) {
    // TODO: handle later
}`,
            after: `// ✅ Structured logging + metrics + propagation
try {
    paymentGateway.charge(ride.getFare());
} catch (PaymentException e) {
    log.error("Payment failed: rideId={}, amount={}, gateway={}",
        ride.getId(), ride.getFare(), gateway.name(), e);
    paymentFailureCounter.increment();
    throw new RidePaymentFailedException(ride.getId(), e);
}`,
            explanation: 'Swallowed exceptions make failures invisible. Always: (1) log with context, (2) increment error metric for alerting, (3) propagate or handle explicitly. Never leave empty catch blocks.',
        },
        P002: {
            before: `// ❌ Unstructured output — impossible to query
System.out.println("Ride booked: " + ride.getId());
logger.info("Processing payment");`,
            after: `// ✅ Structured logging with MDC context
MDC.put("rideId", ride.getId());
MDC.put("driverId", ride.getDriverId());
log.info("Ride booked: fare={}, type={}, surge={}",
    ride.getFare(), ride.getType(), ride.getSurge());`,
            explanation: 'At 50K TPS, finding one ride\'s logs in Kibana requires structured fields. MDC propagates rideId/driverId across all log entries automatically.',
        },
        P003: {
            before: `// ❌ No resilience — one timeout kills everything
PaymentResult result = restTemplate.postForObject(
    PAYMENT_URL, request, PaymentResult.class);`,
            after: `// ✅ Circuit breaker + retry + timeout
@CircuitBreaker(name = "payment", fallbackMethod = "paymentFallback")
@Retry(name = "payment")
@TimeLimiter(name = "payment")
public CompletableFuture<PaymentResult> charge(PaymentRequest req) {
    return CompletableFuture.supplyAsync(() ->
        restTemplate.postForObject(PAYMENT_URL, req, PaymentResult.class));
}

public CompletableFuture<PaymentResult> paymentFallback(
        PaymentRequest req, Throwable t) {
    log.warn("Payment circuit open, queuing: {}", req.getRideId());
    return CompletableFuture.completedFuture(PaymentResult.queued());
}`,
            explanation: 'Wrap every external call with Resilience4j. Circuit breaker prevents cascade. Retry handles transient errors. TimeLimiter bounds waiting. Fallback maintains partial availability.',
        },
        P004: {
            before: `// ❌ No metrics — blind during incidents
public Ride bookRide(RideRequest req) {
    // ... business logic with no instrumentation
    return ride;
}`,
            after: `// ✅ Instrumented with metrics and tracing
private final Counter bookingCounter;
private final Timer bookingTimer;

public Ride bookRide(RideRequest req) {
    return bookingTimer.record(() -> {
        Ride ride = processBooking(req);
        bookingCounter.increment();
        return ride;
    });
}`,
            explanation: 'Without metrics, incidents are detected by user complaints (MTTD = hours). With counters and timers, alerts fire in seconds. Instrument every critical business operation.',
        },
        P005: {
            before: `// ❌ No validation — trusting external input
public void createRide(RideRequest req) {
    rideRepository.save(new Ride(req));
}`,
            after: `// ✅ Validate at boundary
public void createRide(@Valid RideRequest req) {
    Objects.requireNonNull(req.getPickupLocation(), "pickup required");
    Objects.requireNonNull(req.getDropoffLocation(), "dropoff required");
    Preconditions.checkArgument(req.getPassengers() > 0, "passengers > 0");
    rideRepository.save(new Ride(req));
}`,
            explanation: 'Validate at system boundaries, trust internally. @Valid on DTOs catches malformed input. requireNonNull guards against nulls. Prevents corrupt data in the database.',
        },
    };

    const diff = diffs[ruleId];
    if (diff) return diff;

    return {
        before: `// Issue: ${issue.title}\n// See description for the anti-pattern`,
        after: `// Apply: ${issue.strategy}`,
        explanation: issue.description,
    };
}

// ─── STEP 4: FINAL REPORT ───────────────────────────────────────────────────
function renderFinalReport(issues, score, meta) {
    const criticalCount = issues.filter(i => i.severity === 'Critical').length;
    const majorCount = issues.filter(i => i.severity === 'Major').length;
    const suggestCount = issues.filter(i => i.severity === 'Suggestion').length;
    const aiIssues = issues.filter(i => i.fromAI);

    let overallSeverity;
    if (criticalCount > 0) overallSeverity = 'Critical';
    else if (majorCount > 0) overallSeverity = 'Major';
    else overallSeverity = 'Suggestion';

    let html = '';

    // Score header
    html += `
  <div class="final-report">
    <div class="report-block">
      <div class="report-block-header">
        📊 Maintainability Score: ${score}/10
      </div>
      <div class="report-block-body">
        <div class="severity-row">
          <div class="severity-mini">
            <div class="count" style="color:var(--red)">${criticalCount}</div>
            <div class="label">Critical</div>
          </div>
          <div class="severity-mini">
            <div class="count" style="color:var(--orange)">${majorCount}</div>
            <div class="label">Major</div>
          </div>
          <div class="severity-mini">
            <div class="count" style="color:var(--yellow)">${suggestCount}</div>
            <div class="label">Suggestion</div>
          </div>
        </div>
      </div>
    </div>`;

    // Severity block
    html += `
    <div class="report-block">
      <div class="report-block-header">
        🔴 Severity: ${overallSeverity}
      </div>
      <div class="report-block-body">
        <p>${overallSeverity === 'Critical'
            ? 'This code has critical architectural defects that <strong>WILL</strong> cause failures in production under load. Merge should be <strong>blocked</strong> until resolved.'
            : overallSeverity === 'Major'
                ? 'Major structural issues found. These will degrade performance and maintainability over time. <strong>Address before merge.</strong>'
                : 'Only minor suggestions. Code is production-acceptable with recommended improvements.'
        }</p>
      </div>
    </div>`;

    // Technical debt
    html += `
    <div class="report-block">
      <div class="report-block-header">
        🧱 Technical Debt Identified
      </div>
      <div class="report-block-body">
        <ul>`;
    if (issues.length === 0) {
        html += '<li>No significant technical debt detected.</li>';
    } else {
        for (const issue of issues) {
            html += `<li><strong>[${issue.severity}]</strong> ${esc(issue.title)} — ${esc(issue.description.substring(0, 120))}${issue.description.length > 120 ? '...' : ''}</li>`;
        }
    }
    html += `</ul></div></div>`;

    // Architectural risk
    html += `
    <div class="report-block">
      <div class="report-block-header">
        🚨 Architectural Risk
      </div>
      <div class="report-block-body">
        <ul>`;

    const riskQuestions = [
        { q: 'What happens at high traffic?', answer: generateHighTrafficRisk(issues) },
        { q: 'What breaks at scale?', answer: generateScaleBreakRisk(issues) },
    ];
    for (const { q, answer } of riskQuestions) {
        html += `<li><strong>${q}</strong><br/>${esc(answer)}</li>`;
    }
    html += `</ul></div></div>`;

    // Refactored solution summary
    html += `
    <div class="report-block">
      <div class="report-block-header">
        ✅ Refactored Solution Summary
      </div>
      <div class="report-block-body">
        <ul>`;
    for (const issue of issues.filter(i => i.severity !== 'Suggestion')) {
        html += `<li><strong>${esc(issue.id)}:</strong> ${esc(issue.strategy)}</li>`;
    }
    if (issues.filter(i => i.severity !== 'Suggestion').length === 0) {
        html += '<li>No mandatory refactoring required. See suggestions tab for optional improvements.</li>';
    }
    html += `</ul></div></div>`;

    // AI Analysis Summary (only if AI findings exist)
    if (aiIssues.length > 0) {
        html += `
    <div class="report-block">
      <div class="report-block-header" style="background:linear-gradient(90deg,rgba(139,92,246,0.15),transparent);border-left:3px solid #8b5cf6;">
        ✨ AI Analysis Summary (Gemini)
      </div>
      <div class="report-block-body">
        <p style="color:var(--text-2);margin-bottom:12px;">Gemini AI found <strong style="color:#a78bfa">${aiIssues.length} additional issue${aiIssues.length > 1 ? 's' : ''}</strong> through deep semantic analysis:</p>
        <ul>`;
        for (const issue of aiIssues) {
            html += `<li><strong>[${issue.severity}] ${esc(issue.title)}</strong> — ${esc(issue.description.substring(0, 120))}${issue.description.length > 120 ? '...' : ''}</li>`;
        }
        html += `</ul></div></div>`;
    }

    // Verification strategy
    html += `
    <div class="report-block">
      <div class="report-block-header">
        🔍 Verification Strategy
      </div>
      <div class="report-block-body">
        <table class="verification-table">
          <tr><th>Category</th><th>Strategy</th></tr>
          <tr><td class="vt-cat">Unit Tests</td><td>Verify each extracted class independently. Mock external dependencies. Aim for >80% branch coverage on service layer.</td></tr>
          <tr><td class="vt-cat">Load Testing</td><td>Run Gatling/k6 at ${meta.scale || '10K TPS'} sustained for 30 minutes. Monitor: p99 latency, error rate, GC pause time, thread count.</td></tr>
          <tr><td class="vt-cat">Memory Profiling</td><td>Run async-profiler / VisualVM during load test. Verify: no heap growth trend, bounded cache size stable, no leaked file descriptors.</td></tr>
          <tr><td class="vt-cat">Concurrency Test</td><td>Run ThreadSanitizer or stress-test with 100 concurrent threads. Verify: no data corruption, no deadlocks, correct atomic operations.</td></tr>
          <tr><td class="vt-cat">Integration Test</td><td>Verify circuit breaker opens on downstream failure. Verify retry logic with fault injection (Chaos Monkey). Validate structured log output in ELK.</td></tr>
        </table>
      </div>
    </div>`;

    html += '</div>';
    return html;
}

function generateHighTrafficRisk(issues) {
    const risks = [];
    if (issues.some(i => i.id?.startsWith('R001'))) risks.push('Unbounded caches will exhaust heap memory causing OOM kills.');
    if (issues.some(i => i.id?.startsWith('R004'))) risks.push('Blocking I/O will exhaust thread pool causing request queueing and timeouts.');
    if (issues.some(i => i.id?.startsWith('C002'))) risks.push('Non-thread-safe collections will corrupt under concurrent access.');
    if (issues.some(i => i.id?.startsWith('C003'))) risks.push('Unbounded thread pool will create thousands of threads consuming all memory.');
    if (issues.some(i => i.id?.startsWith('P003'))) risks.push('External service hiccup with no circuit breaker will cascade into full system outage.');
    if (risks.length === 0) return 'No critical high-traffic risks detected. Ensure load testing validates this assessment.';
    return risks.join(' ');
}

function generateScaleBreakRisk(issues) {
    const risks = [];
    if (issues.some(i => i.id?.startsWith('A001'))) risks.push('God classes create merge conflict bottlenecks as team grows.');
    if (issues.some(i => i.id?.startsWith('E001'))) risks.push('Type-based switches break every time a new ride/payment type is added.');
    if (issues.some(i => i.id?.startsWith('P001'))) risks.push('Swallowed exceptions make failures invisible — MTTD becomes hours.');
    if (issues.some(i => i.id?.startsWith('P004'))) risks.push('No observability means engineers are blind during incidents.');
    if (issues.some(i => i.id?.startsWith('C004'))) risks.push('Race conditions on shared state will cause incorrect calculations at high concurrency.');
    if (risks.length === 0) return 'No significant scale-break risks. Architecture appears sound for horizontal scaling.';
    return risks.join(' ');
}

// ─── Markdown Export ─────────────────────────────────────────────────────────
function generateMarkdownReport(issues, score, meta) {
    const criticals = issues.filter(i => i.severity === 'Critical');
    const majors = issues.filter(i => i.severity === 'Major');
    const suggests = issues.filter(i => i.severity === 'Suggestion');

    let md = `# Careem Pre-PR Code Audit Report\n\n`;
    md += `**Service:** ${meta.service || 'N/A'}  \n`;
    md += `**Scale:** ${meta.scale || 'N/A'}  \n`;
    md += `**Stack:** ${meta.tech || 'N/A'}  \n`;
    md += `**Language:** ${meta.lang}  \n`;
    md += `**Lines:** ${meta.totalLines}  \n`;
    md += `**Date:** ${new Date().toISOString().split('T')[0]}  \n\n`;
    md += `---\n\n`;
    md += `## 📊 Maintainability Score: ${score}/10\n\n`;
    md += `| Severity   | Count |\n|------------|-------|\n`;
    md += `| 🔴 Critical | ${criticals.length} |\n`;
    md += `| 🟠 Major    | ${majors.length} |\n`;
    md += `| 🟡 Suggestion | ${suggests.length} |\n\n`;
    md += `---\n\n## TASK_LIST\n\n`;

    for (const issue of issues) {
        md += `### ${issue.severity}: ${issue.title}\n\n`;
        md += `- **ID:** ${issue.id}\n`;
        md += `- **Location:** ${issue.location || 'N/A'}\n`;
        md += `- **Risk Type:** ${issue.riskType}\n`;
        md += `- **Description:** ${issue.description}\n`;
        md += `- **Impact at Scale:** ${issue.impact}\n`;
        md += `- **Refactor Strategy:** ${issue.strategy}\n\n`;
    }

    md += `---\n\n## Verification Strategy\n\n`;
    md += `| Category | Strategy |\n|----------|----------|\n`;
    md += `| Unit Tests | Verify each class independently with >80% branch coverage |\n`;
    md += `| Load Testing | ${meta.scale || '10K TPS'} sustained 30 min (Gatling/k6) |\n`;
    md += `| Memory Profiling | async-profiler during load test |\n`;
    md += `| Concurrency | ThreadSanitizer + 100 concurrent threads |\n`;

    // AI findings
    const aiIssues = issues.filter(i => i.fromAI);
    if (aiIssues.length > 0) {
        md += `\n---\n\n## ✨ AI Analysis (Gemini)\n\n`;
        md += `Gemini AI detected ${aiIssues.length} additional issue(s):\n\n`;
        for (const issue of aiIssues) {
            md += `### ${issue.severity}: ${issue.title}\n\n`;
            md += `- **ID:** ${issue.id}\n`;
            md += `- **Location:** ${issue.location || 'N/A'}\n`;
            md += `- **Risk Type:** ${issue.riskType}\n`;
            md += `- **Description:** ${issue.description}\n`;
            md += `- **Impact at Scale:** ${issue.impact}\n`;
            md += `- **Fix:** ${issue.strategy}\n\n`;
        }
    }

    return md;
}

// ─── Utility ─────────────────────────────────────────────────────────────────
function esc(str) {
    if (typeof str !== 'string') return '';
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
}

// Expose globals
window.renderTaskList = renderTaskList;
window.renderArchitectureSummary = renderArchitectureSummary;
window.renderRefactorProposal = renderRefactorProposal;
window.renderFinalReport = renderFinalReport;
window.generateMarkdownReport = generateMarkdownReport;
window.esc = esc;
