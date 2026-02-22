/**
 * CAREEM PRE-PR CODE AUDITOR
 * Core 5-Dimension Static Analysis Engine
 * Thinks at scale: millions of rides/day, high concurrency, microservices.
 */

'use strict';

// ─── Dimension 1: Resource & Memory Safety ───────────────────────────────────
const resourceRules = [
  {
    id: 'R001',
    title: 'Unbounded Collection / Cache Growth',
    severity: 'Critical',
    riskType: 'Resource & Memory Safety',
    patterns: [
      /new\s+(HashMap|ArrayList|HashSet|LinkedList|ConcurrentHashMap|TreeMap)\s*<[^>]*>\s*\(\s*\)/i,
      /static\s+(final\s+)?(Map|List|Set|Cache|HashMap|ConcurrentHashMap)/i,
    ],
    negativePatterns: [/capacity\s*=|maximumSize|maxSize|eviction|TTL|expiry|caffeine|guava.*cache/i],
    description: 'A static or instance-level collection with no size bound. At 50K TPS this becomes an unbounded memory sink — GC pressure spikes, heap exhausts, pod crashes.',
    impact: 'At scale: Memory exhaustion within minutes under sustained load. OOM kills service pods. Cascading failures across dependent microservices.',
    strategy: 'Replace with bounded cache (Caffeine, Guava Cache) with explicit `maximumSize()`, `expireAfterWrite()`. For distributed scale, use Redis with TTL instead of in-process maps.',
  },
  {
    id: 'R002',
    title: 'Static Mutable State Retention',
    severity: 'Critical',
    riskType: 'Resource & Memory Safety',
    patterns: [
      /static\s+(private\s+|public\s+|protected\s+)?(final\s+)?(?!Logger|log|LOG|LOGGER|String\s+[A-Z_]+|int\s+[A-Z_]+|long\s+[A-Z_]+)(Map|List|Set|Queue|Collection|Object|[A-Z]\w+)\s+\w+\s*=/i,
    ],
    description: 'Static mutable fields accumulate state across requests. In JVM microservices with thread pools, this is a shared mutation hotspot.',
    impact: 'At scale: Data corruption under concurrent writes. Cross-request state leakage breaks tenant isolation in multi-tenant environments.',
    strategy: 'Use request-scoped beans (`@RequestScope`) or pass state explicitly through method parameters. If shared, use `ConcurrentHashMap` with explicit eviction policy.',
  },
  {
    id: 'R003',
    title: 'Unclosed Resource / Stream',
    severity: 'Critical',
    riskType: 'Resource & Memory Safety',
    patterns: [
      /new\s+(FileInputStream|FileOutputStream|BufferedReader|BufferedWriter|InputStreamReader|Connection|Statement|PreparedStatement|ResultSet|Socket|ServerSocket)/i,
    ],
    negativePatterns: [/try\s*\(|\.close\(\)|try-with-resources|finally\s*\{[^}]*\.close/i],
    description: 'Resource opened without guaranteed close path. File descriptors and DB connections are finite OS resources.',
    impact: 'At scale: FD exhaustion causes connection pool starvation. "Too many open files" errors bring entire service down.',
    strategy: 'Use try-with-resources for all `Closeable` types. For DB connections use connection pooling (HikariCP) and never hold connections longer than the transaction boundary.',
  },
  {
    id: 'R004',
    title: 'Blocking I/O in Synchronous Context',
    severity: 'Major',
    riskType: 'Resource & Memory Safety',
    patterns: [
      /Thread\.sleep\(|\.wait\(|Object\.wait\(|\bsynchronized\s*\(/i,
      /\.get\(\s*\)\s*;/,
      /Future\.get\(\)/,
    ],
    description: 'Blocking calls occupy a thread for their full duration. In thread-per-request models with limited pools, this starves concurrent requests.',
    impact: 'At scale: Thread pool exhaustion under load spike. Latency tail (p99) explodes. Upstream timeouts cascade.',
    strategy: 'Replace `Future.get()` with `CompletableFuture.thenApply()`. Migrate to reactive (WebFlux/Reactor) or async handlers. Set explicit timeouts on all blocking calls.',
  },
  {
    id: 'R005',
    title: 'High Object Churn / Allocation in Hot Path',
    severity: 'Major',
    riskType: 'Resource & Memory Safety',
    patterns: [
      /new\s+\w+\([^)]*\)\s*[;,]/g,
      /String\.format\(|\.toUpperCase\(\)|\.toLowerCase\(\)|\.split\(|\.substring\(/,
    ],
    description: 'Excessive short-lived object allocation in request-handling code triggers frequent minor GC cycles.',
    impact: 'At scale: GC pauses of 50–200ms at high allocation rates degrade p99 latency across entire service fleet.',
    strategy: 'Pool frequently-allocated objects. Use `StringBuilder` instead of `String.format` in hot paths. Profile with async-profiler before optimizing.',
  },
];

// ─── Dimension 2: Architectural Integrity ────────────────────────────────────
const architectureRules = [
  {
    id: 'A001',
    title: 'God Class / Violation of Single Responsibility Principle',
    severity: 'Critical',
    riskType: 'Architectural Integrity',
    patterns: [],
    lineLengthThreshold: 300,
    description: 'A class exceeding 300 lines almost certainly handles multiple concerns — orchestration, validation, persistence, and transformation in one place.',
    impact: 'At scale: Concurrent modifications from multiple feature teams create merge conflicts and regression bugs. One change breaks unrelated flows.',
    strategy: 'Decompose by responsibility: extract Validator, Repository/DAO, Mapper (DTO↔Domain), and Orchestrator. Each class should answer "what is your ONE job?" in one sentence.',
  },
  {
    id: 'A002',
    title: 'Business Logic in Controller / Handler Layer',
    severity: 'Critical',
    riskType: 'Architectural Integrity',
    patterns: [
      /(@Controller|@RestController|@RequestMapping|@GetMapping|@PostMapping|@PutMapping|@DeleteMapping)/i,
    ],
    businessLogicInControllerPatterns: [
      /if\s*\([^)]{20,}\)/,
      /for\s*\(|while\s*\(/,
      /\.save\(|\.update\(|\.delete\(|\.findBy/i,
      /throw\s+new\s+\w+Exception/,
    ],
    description: 'Controllers detected with conditional logic, loops, or repository calls. Controllers must only translate HTTP ↔ Domain, not implement rules.',
    impact: 'At scale: Business rules become untestable fragments. No reuse across gRPC or event-driven consumers. Rules scatter across endpoints creating behavioral inconsistency.',
    strategy: 'Move all logic into a dedicated `*Service` class. Controller becomes a thin adapter: parse → delegate to service → serialize response. Service is fully unit-testable without HTTP context.',
  },
  {
    id: 'A003',
    title: 'Hardcoded Configuration / Magic Values',
    severity: 'Major',
    riskType: 'Architectural Integrity',
    patterns: [
      /=\s*["']\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}["']/,
      /=\s*["'](http:\/\/|https:\/\/)[^"']+["']/,
      /"password"\s*:\s*"[^"]+"/i,
      /timeout\s*=\s*\d{4,}/i,
      /maxRetry\s*=\s*\d+/i,
      /=\s*\d{4,}\s*;/,
    ],
    description: 'Hardcoded URLs, timeouts, limits, or credentials embedded in source code.',
    impact: 'At scale: Environment promotion (dev→staging→prod) requires code changes. Secrets in code leak to logs and version control. Incident response cannot change behavior without redeployment.',
    strategy: 'Extract to `@ConfigurationProperties` (Spring) or environment variables. Use a secret manager (Vault, AWS Secrets Manager) for credentials. Zero hardcoded values in production code.',
  },
  {
    id: 'A004',
    title: 'Circular Dependency / Tight Layer Coupling',
    severity: 'Major',
    riskType: 'Architectural Integrity',
    patterns: [
      /import\s+.*\.(controller|api|rest)\.\w+/i,
      /import\s+.*\.(repository|dao|persistence)\.\w+.*service/i,
    ],
    description: 'Services importing controller types or repositories importing service types creates circular dependency graphs.',
    impact: 'At scale: Prevents independent deployment of modules. Makes testing require full application context. Breaks the dependency inversion principle.',
    strategy: 'Enforce strict layering: Controller→Service→Repository. Use interfaces at layer boundaries. Apply Dependency Inversion: high-level modules depend on abstractions, not concretions.',
  },
  {
    id: 'A005',
    title: 'Missing Domain Abstraction / Anemic Domain Model',
    severity: 'Major',
    riskType: 'Architectural Integrity',
    patterns: [
      /class\s+\w+\s*\{[^}]*\b(get\w+|set\w+)\s*\([^)]*\)\s*\{/i,
    ],
    negativePatterns: [/void\s+\w+\s*\([^)]+\)\s*\{|boolean\s+\w+\s*\(|String\s+compute|calculate|validate/i],
    description: 'Domain objects appear to be pure data holders (only getters/setters) with no behavior. Business rules live outside the domain in service/utility classes.',
    impact: 'At scale: Business invariants get duplicated across multiple services. Inconsistency grows over time as rule enforcement diverges across codebases.',
    strategy: 'Enrich domain objects with behavior: `ride.complete()`, `driver.assignRide()`, `payment.process()`. Move validation and rule enforcement inside domain models.',
  },
];

// ─── Dimension 3: Concurrency & Thread Safety ─────────────────────────────────
const concurrencyRules = [
  {
    id: 'C001',
    title: 'Non-Thread-Safe Singleton with Shared Mutable State',
    severity: 'Critical',
    riskType: 'Concurrency & Thread Safety',
    patterns: [
      /private\s+static\s+\w+\s+instance\s*;/i,
      /getInstance\s*\(\s*\)/i,
    ],
    negativePatterns: [/synchronized|volatile|AtomicReference|enum\s+\w+\s*\{/i],
    description: 'Singleton pattern without `volatile` keyword or double-checked locking. In multi-threaded environments, partially constructed instances can be visible to other threads.',
    impact: 'At scale: Race conditions during startup under concurrent initialization. Stale state reads cause incorrect behavior in ride-matching or pricing logic.',
    strategy: 'Use enum-based singleton (thread-safe by JVM guarantee) or `@Component` / DI container to manage lifecycle. Avoid manual singleton patterns entirely in Spring/DI contexts.',
  },
  {
    id: 'C002',
    title: 'Non-Thread-Safe Collection in Concurrent Context',
    severity: 'Critical',
    riskType: 'Concurrency & Thread Safety',
    patterns: [
      /new\s+HashMap\s*<|new\s+ArrayList\s*<|new\s+HashSet\s*</i,
    ],
    concurrentContextPatterns: [/Thread|Runnable|ExecutorService|@Async|CompletableFuture|parallelStream|Callable/i],
    description: '`HashMap`, `ArrayList`, and `HashSet` are NOT thread-safe. In concurrent contexts they can corrupt their internal structure.',
    impact: 'At scale: Infinite loops inside HashMap during concurrent resize (Java <8). Data loss. Corrupted internal state causes NPEs in unrelated code paths.',
    strategy: 'Use `ConcurrentHashMap`, `CopyOnWriteArrayList`, or `Collections.synchronizedList()` with explicit synchronization. For read-heavy: prefer `ConcurrentHashMap.computeIfAbsent()`.',
  },
  {
    id: 'C003',
    title: 'Executor / Thread Pool Misconfiguration',
    severity: 'Major',
    riskType: 'Concurrency & Thread Safety',
    patterns: [
      /Executors\.newFixedThreadPool\(\d+\)/i,
      /Executors\.newCachedThreadPool\(\)/i,
      /new\s+ThreadPoolExecutor\s*\(/i,
    ],
    negativePatterns: [/RejectedExecutionHandler|CallerRunsPolicy|ThreadPoolTaskExecutor|corePoolSize/i],
    description: '`newCachedThreadPool()` creates unbounded threads. `newFixedThreadPool` uses unbounded queue by default causing OOM.',
    impact: 'At scale: Thread explosion under burst traffic. Memory exhaustion from thread stacks (1MB each). JVM crash from OutOfMemoryError.',
    strategy: 'Use `ThreadPoolTaskExecutor` (Spring) with explicit `corePoolSize`, `maxPoolSize`, `queueCapacity`, and `RejectedExecutionHandler`. Always name threads for observability.',
  },
  {
    id: 'C004',
    title: 'Race Condition on Shared Mutable Variable',
    severity: 'Critical',
    riskType: 'Concurrency & Thread Safety',
    patterns: [
      /\+\+\s*\w+|--\s*\w+|\w+\s*\+\+|\w+\s*--/,
      /\w+\s*=\s*\w+\s*[+\-*\/]\s*\d+/,
    ],
    concurrentContextPatterns: [/Thread|Runnable|ExecutorService|@Async|CompletableFuture|parallelStream/i],
    description: 'Non-atomic read-modify-write operations on shared variables without synchronization.',
    impact: 'At scale: Lost updates to counters, balance fields, or state flags. In payment services, this causes under/over-charging. Impossible to reproduce in development.',
    strategy: 'Use `AtomicInteger`, `AtomicLong`, `AtomicReference` for simple counters. Use `ReentrantLock` or `synchronized` for compound operations. Use immutable value objects wherever possible.',
  },
  {
    id: 'C005',
    title: 'Deadlock Risk from Lock Ordering',
    severity: 'Major',
    riskType: 'Concurrency & Thread Safety',
    patterns: [
      /synchronized\s*\(\s*\w+\s*\)\s*\{[^}]*synchronized\s*\(\s*\w+\s*\)/i,
      /lock\(\)[\s\S]{0,200}lock\(\)/i,
    ],
    description: 'Multiple locks acquired in different orders across threads creates deadlock potential.',
    impact: 'At scale: Service hangs permanently. No response, no error. Requires pod restart. During peak (New Year, Ramadan surges) this is catastrophic.',
    strategy: 'Enforce consistent lock acquisition order. Use `tryLock()` with timeout. Prefer higher-level constructs (`StampedLock`, `ReadWriteLock`). Better: redesign to avoid shared mutable state.',
  },
];

// ─── Dimension 4: Extensibility & Maintainability ───────────────────────────
const extensibilityRules = [
  {
    id: 'E001',
    title: 'Violation of Open-Closed Principle (OCP) — Switch/If-Else on Type',
    severity: 'Critical',
    riskType: 'Extensibility & Maintainability',
    patterns: [
      /switch\s*\(\s*\w+\s*\)\s*\{/i,
      /if\s*\([^)]*type|if\s*\([^)]*kind|if\s*\([^)]*category|if\s*\([^)]*mode/i,
    ],
    description: 'Type-based branching cascades: every new payment method, ride type, or notification channel requires modifying this class. Classic OCP violation.',
    impact: 'At scale: Adding a new ride type (shared, corporate, delivery) requires touching, retesting, and redeploying a central class. Risk of regression with every addition.',
    strategy: 'Apply Strategy Pattern: define interface `RideStrategy`, implement `SharedRideStrategy`, `PremiumRideStrategy`, `DeliveryStrategy`. Use a Strategy Registry (Map<Type, Strategy>) to eliminate the switch entirely.',
  },
  {
    id: 'E002',
    title: 'Missing Dependency Injection — Hard-Wired Dependencies',
    severity: 'Major',
    riskType: 'Extensibility & Maintainability',
    patterns: [
      /=\s*new\s+\w+Service\s*\(|=\s*new\s+\w+Repository\s*\(|=\s*new\s+\w+Client\s*\(|=\s*new\s+\w+Manager\s*\(/i,
    ],
    description: 'Dependencies instantiated with `new` inside consuming classes create hard coupling. The class owns its dependencies instead of receiving them.',
    impact: 'At scale: Unit tests require real infrastructure (DB, Kafka, HTTP). Impossible to mock, impossible to test in isolation. Test coverage stagnates below 30%.',
    strategy: 'Constructor-inject all dependencies. Accept interface types, not concrete classes. Annotate with `@Autowired` / `@Inject` or use explicit DI container wiring. Test with mocks cleanly.',
  },
  {
    id: 'E003',
    title: 'Long Method — Exceeds 40 Lines',
    severity: 'Major',
    riskType: 'Extensibility & Maintainability',
    patterns: [],
    methodLengthThreshold: 40,
    description: 'Methods exceeding 40 lines typically perform multiple steps that should be named and separated. Cognitive load increases exponentially with method length.',
    impact: 'At scale: Long methods are the #1 cause of merge conflicts in high-velocity teams. Impossible to unit test: each path requires full method execution.',
    strategy: 'Apply Extract Method refactoring. Each extracted method gets a descriptive name that documents intent. Rule: every method should do ONE thing you can describe without "and".',
  },
  {
    id: 'E004',
    title: 'Poor Naming Clarity — Abbreviated or Generic Names',
    severity: 'Suggestion',
    riskType: 'Extensibility & Maintainability',
    patterns: [
      /\b(int|String|long|boolean|Object)\s+(d|e|f|g|h|i|j|k|l|m|n|o|p|q|r|s|t|u|v|w|x|y|z|tmp|temp|obj|val|data|info|res|ret|result)\b/i,
      /\b(var|let|const)\s+(d|e|f|g|h|obj|tmp|temp|data|info|res)\s*=/i,
    ],
    description: 'Generic names like `data`, `temp`, `obj`, `res` or single-character names carry no semantic meaning.',
    impact: 'At scale: 6-month-old code becomes archaeology. Onboarding new engineers takes 3x longer. Code review catches fewer bugs when intent is opaque.',
    strategy: 'Name types after domain concepts: `activeRide`, `driverLocation`, `surgeMultiplier`, `fareBreakdown`. Names should reveal intent not type.',
  },
  {
    id: 'E005',
    title: 'Missing Interface Abstraction for External Dependencies',
    severity: 'Major',
    riskType: 'Extensibility & Maintainability',
    patterns: [
      /class\s+\w+\s+(extends\s+\w+)?\s*\{[^}]{0,200}(RestTemplate|HttpClient|OkHttpClient|JdbcTemplate|MongoTemplate|KafkaTemplate)/i,
    ],
    description: 'Direct dependency on concrete HTTP or messaging clients without an interface abstraction.',
    impact: 'At scale: Cannot swap transport layer (REST → gRPC, Kafka → SQS). Cannot mock in tests. Cannot add circuit breaker or retry wrapper without changing business logic.',
    strategy: 'Define `NotificationPort`, `PaymentGatewayPort`, `RideRepositoryPort` interfaces. Implementations become adapters (Hexagonal Architecture). Business logic talks only to ports, never to concrete infrastructure.',
  },
];

// ─── Dimension 5: Production Readiness ──────────────────────────────────────
const productionRules = [
  {
    id: 'P001',
    title: 'Swallowed Exception / Empty Catch Block',
    severity: 'Critical',
    riskType: 'Production Readiness',
    patterns: [
      /catch\s*\([^)]+\)\s*\{\s*\}/i,
      /catch\s*\([^)]+\)\s*\{\s*\/\/[^\n]*\s*\}/i,
      /catch\s*\([^)]+\)\s*\{\s*e\.printStackTrace\(\)\s*\}/i,
    ],
    description: 'Exception silently swallowed or only printed to stdout. No propagation, no alerting, no metrics increment.',
    impact: 'At scale: Failures are invisible. A payment service silently dropping `PaymentGatewayException` causes revenue loss with no on-call alert. Mean Time To Detect (MTTD) becomes hours or days.',
    strategy: 'Always log with structured context: `log.error("Payment failed: rideId={}, driverId={}", rideId, driverId, e)`. Re-throw if caller must know. Increment error counter metric for alerting.',
  },
  {
    id: 'P002',
    title: 'Missing Structured Logging Context',
    severity: 'Major',
    riskType: 'Production Readiness',
    patterns: [
      /System\.out\.println|System\.err\.println/i,
      /logger\.(debug|info|warn|error)\s*\(\s*"[^"]+"\s*\)\s*;/i,
    ],
    description: 'Using `System.out.println` or logging without contextual fields (traceId, rideId, driverId) creates unqueryable noise.',
    impact: 'At scale: 50K TPS generates millions of log lines. Without structured context, finding one rider\'s failed payment in Kibana/Splunk takes hours. MTTR explodes.',
    strategy: 'Use SLF4J with MDC: `MDC.put("rideId", ride.getId())`. Always include correlation ID, entity ID, and operation result. Ship structured JSON logs to ELK/Datadog.',
  },
  {
    id: 'P003',
    title: 'No Retry / Resilience for External Service Calls',
    severity: 'Major',
    riskType: 'Production Readiness',
    patterns: [
      /(restTemplate|httpClient|webClient|feign)\.(get|post|put|delete|exchange|getForObject)/i,
    ],
    negativePatterns: [/@Retryable|Retry\.of|CircuitBreaker|resilience4j|Hystrix|@HystrixCommand|retryTemplate/i],
    description: 'External service calls with no retry or circuit-breaker protection.',
    impact: 'At scale: A 200ms payment gateway hiccup fails all in-flight rides. No circuit breaker means cascading failure into the core booking service.',
    strategy: 'Wrap with Resilience4j: `CircuitBreaker` + `Retry` + `TimeLimiter`. Define fallback. Publish `circuit_open` metric. Set timeouts at every network boundary.',
  },
  {
    id: 'P004',
    title: 'Missing Observability Hooks (Metrics / Tracing)',
    severity: 'Major',
    riskType: 'Production Readiness',
    patterns: [],
    metricsAbsenceCheck: true,
    description: 'No metrics instrumentation (Micrometer, Prometheus) or trace spans detected in service code.',
    impact: 'At scale: Engineers are blind during incidents. Cannot identify which endpoint degrades, which dependency is slow, or which code path causes heap growth.',
    strategy: 'Instrument with Micrometer: `Counter.builder("ride.bookings.total").tag("status", status).register(registry).increment()`. Add span decorators for distributed tracing (Sleuth/Zipkin/Jaeger).',
  },
  {
    id: 'P005',
    title: 'Insufficient Input Validation',
    severity: 'Major',
    riskType: 'Production Readiness',
    patterns: [
      /public\s+\w+\s+\w+\s*\([^)]+\)\s*\{[^}]{0,100}(\.save|\.update|\.delete|\.findBy)/i,
    ],
    negativePatterns: [/@Valid|@NotNull|@NotBlank|@Size|@Min|@Max|Preconditions\.check|Objects\.requireNonNull|validate\(/i],
    description: 'Service or repository methods receiving external data without validation annotations or guard clauses.',
    impact: 'At scale: Malformed input propagates into DB as corrupt data. Null pointer exceptions in unexpected places. Potential injection vectors.',
    strategy: 'Use Bean Validation (`@Valid`, `@NotNull`, `@Size`) on all incoming DTOs. Add `Objects.requireNonNull()` to service method entry points. Validate at boundaries, trust internally.',
  },
];

// ─── All Rules ───────────────────────────────────────────────────────────────
const ALL_RULES = [
  ...resourceRules,
  ...architectureRules,
  ...concurrencyRules,
  ...extensibilityRules,
  ...productionRules,
];

/**
 * Detect language from code if 'auto' selected.
 */
function detectLanguage(code) {
  if (/import\s+java\.|public\s+class|@SpringBootApplication|@Service|@Repository|@Controller/i.test(code)) return 'java';
  if (/def\s+\w+\s*\(|import\s+\w+|#.*python|print\s*\(/i.test(code)) return 'python';
  if (/fun\s+\w+\s*\(|val\s+|var\s+|\bdata\s+class\b/i.test(code)) return 'kotlin';
  if (/func\s+\w+\s*\(|package\s+main|:=\s*/i.test(code)) return 'go';
  if (/using\s+System|namespace\s+|public\s+class\s+\w+\s*:/i.test(code)) return 'csharp';
  if (/<\?php|\$\w+\s*=|echo\s+/i.test(code)) return 'php';
  if (/const\s+|let\s+|=>\s*\{|require\(|module\.exports|import\s+.*from/i.test(code)) return 'javascript';
  return 'unknown';
}

/**
 * Count total lines in code.
 */
function countLines(code) {
  return code.split('\n').length;
}

/**
 * Count lines per method (heuristic: find function/method blocks).
 */
function findLongMethods(code) {
  const longMethods = [];
  // Match method-like blocks by braces heuristic
  const lines = code.split('\n');
  let methodStart = -1;
  let methodName = '';
  let depth = 0;
  const methodPattern = /^\s*(public|private|protected|static|async|def|func|fun)[\w\s<>,\[\]]*\w+\s*\([^)]*\)\s*(\{|:)/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (methodStart === -1 && methodPattern.test(line)) {
      methodStart = i;
      const match = line.match(/\b(\w+)\s*\(/);
      methodName = match ? match[1] : `method_at_line_${i + 1}`;
      depth = 0;
    }
    if (methodStart !== -1) {
      for (const ch of line) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
      }
      if (depth <= 0 && methodStart !== -1) {
        const length = i - methodStart + 1;
        if (length > 40) {
          longMethods.push({ name: methodName, startLine: methodStart + 1, length });
        }
        methodStart = -1;
        methodName = '';
      }
    }
  }
  return longMethods;
}

/**
 * Detect if code is inside a concurrent context (has threading constructs).
 */
function isConcurrentContext(code) {
  return /Thread|Runnable|ExecutorService|@Async|CompletableFuture|parallelStream|Callable|coroutine|goroutine|async\s+def|asyncio/i.test(code);
}

/**
 * Check if metrics/observability is present.
 */
function hasObservability(code) {
  return /Micrometer|Counter\.|Timer\.|Gauge\.|registry|@Timed|@Counted|Prometheus|Datadog|Span\.|Tracer|MDC|traceId|spanId/i.test(code);
}

/**
 * Check if code is a controller class.
 */
function isControllerClass(code) {
  return /@Controller|@RestController|@RequestMapping|Route\s*\(|router\.|app\.(get|post|put|delete)\s*\(/i.test(code);
}

/**
 * Main audit function — runs all enabled dimensions.
 */
function auditCode(code, options = {}) {
  const {
    language: langOverride = 'auto',
    optResource = true,
    optArch = true,
    optConcurrency = true,
    optExtensibility = true,
    optProduction = true,
    service = '',
    scale = '',
    tech = '',
  } = options;

  const lang = langOverride === 'auto' ? detectLanguage(code) : langOverride;
  const totalLines = countLines(code);
  const concurrent = isConcurrentContext(code);
  const hasMetrics = hasObservability(code);
  const isController = isControllerClass(code);
  const longMethods = findLongMethods(code);
  const issues = [];

  const dimensionMap = {
    resource:      resourceRules,
    architecture:  architectureRules,
    concurrency:   concurrencyRules,
    extensibility: extensibilityRules,
    production:    productionRules,
  };
  const enabledDimensions = {
    resource:      optResource,
    architecture:  optArch,
    concurrency:   optConcurrency,
    extensibility: optExtensibility,
    production:    optProduction,
  };

  for (const [dim, rules] of Object.entries(dimensionMap)) {
    if (!enabledDimensions[dim]) continue;

    for (const rule of rules) {
      // Long method check
      if (rule.methodLengthThreshold && longMethods.length > 0) {
        for (const m of longMethods) {
          issues.push({
            ...rule,
            id: `${rule.id}-${m.name}`,
            title: `${rule.title}: \`${m.name}\` (${m.length} lines)`,
            location: `Line ${m.startLine}`,
            linesAffected: m.length,
          });
        }
        continue;
      }

      // God class check
      if (rule.lineLengthThreshold && !rule.patterns.length) {
        if (totalLines > rule.lineLengthThreshold) {
          issues.push({
            ...rule,
            title: `${rule.title}: ${totalLines} lines detected`,
            location: `Entire file (${totalLines} lines)`,
            linesAffected: totalLines,
          });
        }
        continue;
      }

      // Metrics absence check
      if (rule.metricsAbsenceCheck) {
        if (!hasMetrics && totalLines > 50) {
          issues.push({ ...rule, location: 'Entire file', linesAffected: 0 });
        }
        continue;
      }

      // Controller + business logic compound check
      if (rule.businessLogicInControllerPatterns && isController) {
        const hasComplexLogic = rule.businessLogicInControllerPatterns.some(p => p.test(code));
        if (hasComplexLogic) {
          issues.push({ ...rule, location: 'Controller class body', linesAffected: 0 });
        }
        continue;
      }

      // Concurrency-context-specific rules
      if (rule.concurrentContextPatterns) {
        if (!concurrent) continue;
      }

      // Pattern matching
      if (!rule.patterns || rule.patterns.length === 0) continue;

      let matched = false;
      for (const pattern of rule.patterns) {
        if (pattern.test(code)) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;

      // Apply negative patterns (suppress if mitigation already present)
      if (rule.negativePatterns) {
        const mitigated = rule.negativePatterns.some(p => p.test(code));
        if (mitigated) continue;
      }

      // Find approximate line location
      let location = 'Multiple locations';
      for (const pattern of rule.patterns) {
        const lines = code.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (pattern.test(lines[i])) {
            location = `Line ${i + 1}`;
            break;
          }
        }
        if (location !== 'Multiple locations') break;
      }

      issues.push({ ...rule, location, linesAffected: 0 });
    }
  }

  // Deduplicate by base rule id
  const seen = new Set();
  const deduped = issues.filter(issue => {
    const key = issue.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    issues: deduped,
    meta: { lang, totalLines, concurrent, hasMetrics, isController, longMethods, service, scale, tech },
  };
}

/**
 * Compute maintainability score (0–10) from issues.
 */
function computeScore(issues) {
  let deductions = 0;
  for (const issue of issues) {
    if (issue.severity === 'Critical')    deductions += 1.5;
    else if (issue.severity === 'Major') deductions += 0.7;
    else                                  deductions += 0.2;
  }
  return Math.max(0, Math.min(10, 10 - deductions)).toFixed(1);
}

/**
 * Compute coupling / cohesion heuristics.
 */
function computeArchMetrics(code, issues) {
  let couplingScore = 0;
  const importCount = (code.match(/^import\s+/gm) || []).length;
  if (importCount > 15) couplingScore += 2;
  if (importCount > 25) couplingScore += 2;
  if (issues.some(i => i.id?.startsWith('A004'))) couplingScore += 3;
  if (issues.some(i => i.id?.startsWith('A002'))) couplingScore += 2;

  let coupling;
  if (couplingScore >= 5) coupling = 'High';
  else if (couplingScore >= 2) coupling = 'Medium';
  else coupling = 'Low';

  let cohesion;
  const srpViolation = issues.some(i => i.id === 'A001');
  const longMethod = issues.some(i => i.id?.startsWith('E003'));
  if (srpViolation && longMethod) cohesion = 'Low';
  else if (srpViolation || longMethod) cohesion = 'Medium';
  else cohesion = 'High';

  return { coupling, cohesion };
}

/**
 * Detect design pattern in use (heuristic).
 */
function detectPattern(code) {
  if (/implements\s+\w+(Strategy|Policy)|switch\s*\(\s*type|if.*type.*==/.test(code)) return 'Strategy pattern partially applied (or needed)';
  if (/@Service|@Component|@Bean/.test(code)) return 'Spring Dependency Injection';
  if (/Repository|DAO|JpaRepository|MongoRepository/.test(code)) return 'Repository pattern';
  if (/getInstance\s*\(\s*\)/.test(code)) return 'Manual Singleton (unsafe)';
  if (/Builder\s*\(|\.builder\(\)/.test(code)) return 'Builder pattern';
  if (/Observer|EventListener|@EventHandler/.test(code)) return 'Observer / Event-driven';
  if (/Factory|createInstance|newInstance/.test(code)) return 'Factory pattern';
  return 'No clear architectural pattern detected';
}

// Expose globals
window.auditCode = auditCode;
window.computeScore = computeScore;
window.computeArchMetrics = computeArchMetrics;
window.detectPattern = detectPattern;
window.ALL_RULES = ALL_RULES;
