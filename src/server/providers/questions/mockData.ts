import type { Difficulty, QuestionKind, RoleDTO } from "@/shared/types";
import type { SourceQuestion } from "./types";

/**
 * Representative mock dataset standing in for MargdarshakAI's generated
 * questions. It mirrors that product's shape (text, category, difficulty,
 * topic) and adds `expectedPoints` as an answer key for evaluation.
 *
 * All content is synthetic. There is no candidate, resume or company data
 * here, which is also why the "Resume" and "Company" categories (which only
 * make sense with a real profile) are not represented.
 */

export interface MockTopic {
  id: string;
  label: string;
  kind: QuestionKind;
  category: string;
}

export const MOCK_TOPICS: MockTopic[] = [
  { id: "react", label: "React", kind: "technical", category: "Job Description" },
  { id: "javascript", label: "JavaScript", kind: "technical", category: "Job Description" },
  { id: "nodejs", label: "Node.js", kind: "technical", category: "Job Description" },
  { id: "sql", label: "SQL", kind: "technical", category: "Job Description" },
  { id: "dsa", label: "DSA", kind: "technical", category: "Job Description" },
  { id: "system-design", label: "System Design", kind: "technical", category: "Job Description" },
  { id: "projects", label: "Projects", kind: "behavioral", category: "Projects" },
  { id: "behavioral", label: "Behavioral", kind: "behavioral", category: "Behavioral" },
  { id: "hr", label: "HR", kind: "behavioral", category: "HR" },
];

export const MOCK_ROLES: RoleDTO[] = [
  {
    id: "frontend-developer",
    label: "Frontend Developer",
    description: "UI engineering with React and modern JavaScript.",
    topicIds: ["react", "javascript", "behavioral"],
  },
  {
    id: "backend-developer",
    label: "Backend Developer",
    description: "APIs, data and services with Node.js and SQL.",
    topicIds: ["nodejs", "sql", "system-design"],
  },
  {
    id: "full-stack-developer",
    label: "Full Stack Developer",
    description: "End-to-end product work across the stack.",
    topicIds: ["react", "nodejs", "sql", "projects"],
  },
  {
    id: "software-engineer",
    label: "Software Engineer (General)",
    description: "Problem solving, fundamentals and design.",
    topicIds: ["dsa", "system-design", "behavioral"],
  },
];

type Seed = [difficulty: Difficulty, text: string, expectedPoints: string[]];

const BANK: Record<string, Seed[]> = {
  react: [
    ["easy", "What is the difference between props and state in React?", [
      "Props are passed in by the parent and are read-only inside the component",
      "State is owned and updated by the component itself",
      "Changing either one triggers a re-render",
    ]],
    ["easy", "What is the virtual DOM and why does React use it?", [
      "An in-memory representation of the UI tree",
      "React diffs the new tree against the previous one (reconciliation)",
      "Only the changed parts are applied to the real DOM, which batches expensive updates",
    ]],
    ["easy", "Why does React need a key prop when rendering a list?", [
      "Keys give each item a stable identity between renders",
      "They let React match, reorder and reuse elements instead of recreating them",
      "Using the array index breaks state when items are inserted, removed or reordered",
    ]],
    ["medium", "Explain how the useEffect hook works, including the dependency array and cleanup.", [
      "Runs after the render is committed, for side effects such as fetching or subscriptions",
      "The dependency array controls when it re-runs; an empty array means only on mount",
      "The returned cleanup function runs before the next effect and on unmount",
      "Missing dependencies cause stale closures",
    ]],
    ["medium", "What are controlled and uncontrolled components, and when would you use each?", [
      "Controlled: the form value lives in React state and updates through onChange",
      "Uncontrolled: the DOM holds the value and you read it through a ref",
      "Controlled suits validation and dependent fields; uncontrolled suits simple forms and file inputs",
    ]],
    ["medium", "How would you avoid unnecessary re-renders in a React application?", [
      "Memoise components with React.memo and values or callbacks with useMemo and useCallback",
      "Keep state as local as possible and split large contexts",
      "Use stable keys and avoid creating new object or function props on every render",
      "Measure with the React Profiler before optimising",
    ]],
    ["hard", "How does React's reconciliation and Fiber architecture enable concurrent rendering?", [
      "Fiber breaks rendering into units of work that can be paused, resumed or discarded",
      "The render phase is interruptible, the commit phase is synchronous",
      "Updates have priorities (lanes), so urgent input is not blocked by slow renders",
      "This enables features such as transitions and Suspense",
    ]],
    ["hard", "How would you design state management for a large React app with heavy server data?", [
      "Separate server state from client UI state",
      "Use a server-cache library for fetching, caching, invalidation and background refetch",
      "Keep UI state local, lift it only when shared, and use a store for truly global state",
      "Normalise or key cached data and apply optimistic updates with rollback",
    ]],
    ["hard", "Explain React Server Components and how they differ from client components and SSR.", [
      "Server components run only on the server and ship no JavaScript for themselves",
      "They can read data sources directly but cannot use state, effects or browser APIs",
      "Client components are hydrated and handle interactivity",
      "SSR produces HTML for the first paint, while server components reduce the bundle and can stream",
    ]],
  ],
  javascript: [
    ["easy", "What is the difference between var, let and const?", [
      "var is function-scoped and hoisted with an undefined value",
      "let and const are block-scoped and sit in the temporal dead zone until declared",
      "const prevents reassignment but does not make objects immutable",
    ]],
    ["easy", "What is the difference between double equals and triple equals in JavaScript?", [
      "Double equals coerces types before comparing",
      "Triple equals compares both value and type without coercion",
      "Triple equals is preferred because coercion rules cause surprising results",
    ]],
    ["easy", "What is a closure? Give a simple use case.", [
      "A function that remembers variables from the scope where it was created",
      "It keeps access even after the outer function has returned",
      "Use cases include private state, function factories and callbacks",
    ]],
    ["medium", "Explain the JavaScript event loop, including microtasks and macrotasks.", [
      "JavaScript runs one call stack; asynchronous work is queued",
      "Microtasks such as promise callbacks run right after the current task, before rendering",
      "Macrotasks such as timers and I/O callbacks run one per loop iteration",
      "So a resolved promise callback runs before a zero-delay timeout",
    ]],
    ["medium", "How does the keyword this get its value in JavaScript?", [
      "It depends on how the function is called, not where it is defined",
      "A method call binds it to the object; a plain call gives undefined in strict mode",
      "call, apply and bind set it explicitly, and new binds it to the new instance",
      "Arrow functions take it lexically from the enclosing scope",
    ]],
    ["medium", "What is the difference between debouncing and throttling?", [
      "Debounce waits until calls stop for a set delay, then runs once",
      "Throttle runs at most once per interval while calls keep coming",
      "Debounce suits search inputs; throttle suits scroll or resize handlers",
    ]],
    ["hard", "How does prototypal inheritance work, and how do ES6 classes relate to it?", [
      "Objects delegate property lookups along the prototype chain",
      "Constructor functions share methods through their prototype object",
      "Classes are syntax over the same mechanism, with extends wiring the chain and super calling the parent",
    ]],
    ["hard", "How would you find and fix a memory leak in a long-running web application?", [
      "Typical causes: forgotten timers and listeners, detached DOM nodes, growing caches, closures holding large objects",
      "Take heap snapshots and compare them, or use the allocation timeline",
      "Fix by cleaning up on unmount, using weak references and bounding caches",
      "Verify by repeating the scenario and confirming memory returns to baseline",
    ]],
    ["hard", "Compare Promise.all, Promise.allSettled, Promise.race and Promise.any.", [
      "all resolves with every value and rejects on the first rejection",
      "allSettled always resolves with the status of each promise",
      "race settles with the first promise to settle, whether fulfilled or rejected",
      "any resolves with the first fulfilment and rejects only if all reject",
    ]],
  ],
  nodejs: [
    ["easy", "What is Node.js and why is it well suited to I/O-heavy applications?", [
      "A JavaScript runtime built on the V8 engine",
      "It uses a single-threaded event loop with non-blocking I/O",
      "It handles many concurrent connections cheaply but is a poor fit for CPU-heavy work on the main thread",
    ]],
    ["easy", "What is the difference between package.json and package-lock.json?", [
      "package.json declares dependencies with version ranges, plus scripts and metadata",
      "The lock file records the exact resolved version of every package in the tree",
      "Committing the lock file gives reproducible installs",
    ]],
    ["easy", "What is middleware in Express and how does it work?", [
      "A function that receives the request, the response and a next callback",
      "Middleware runs in the order it is registered and can modify or end the request",
      "Used for logging, authentication, parsing and error handling",
    ]],
    ["medium", "How should errors be handled in asynchronous Node.js code?", [
      "Use try and catch around await, and reject or throw rather than swallow errors",
      "Have a central error-handling middleware that maps errors to responses",
      "Separate expected operational errors from programmer bugs",
      "Handle unhandled rejections and uncaught exceptions by logging and restarting cleanly",
    ]],
    ["medium", "What are streams in Node.js and when would you use them?", [
      "They process data in chunks instead of loading it all into memory",
      "Types are readable, writable, duplex and transform",
      "Useful for large files, uploads and proxying responses",
      "Backpressure must be respected, which pipeline handles for you",
    ]],
    ["medium", "How do you secure a REST API built with Node.js?", [
      "Validate and sanitise all input, and use parameterised queries",
      "Authenticate and authorise every request, and hash passwords with a slow algorithm",
      "Apply rate limiting, security headers, CORS rules and HTTPS",
      "Keep secrets in environment variables and keep dependencies patched",
    ]],
    ["hard", "How would you scale a Node.js service and handle CPU-intensive work?", [
      "Run multiple processes or containers behind a load balancer",
      "Keep the service stateless and move sessions and caches to a shared store",
      "Move CPU-heavy work to worker threads or a job queue",
      "Add caching, connection pooling, and monitoring of event-loop lag",
    ]],
    ["hard", "Explain the phases of the Node.js event loop and where process.nextTick fits.", [
      "Phases: timers, pending callbacks, poll, check, close callbacks",
      "setImmediate runs in the check phase, after poll",
      "The nextTick queue and promise microtasks run between operations, before the loop continues",
      "Recursive nextTick calls can starve I/O",
    ]],
    ["hard", "How would you make an API endpoint idempotent and safe to retry?", [
      "Accept an idempotency key from the client and store the outcome against it",
      "Use unique constraints or upserts so a repeat cannot create a duplicate",
      "Return the stored result for a repeated request",
      "Make the write and the key record atomic in one transaction",
    ]],
  ],
  sql: [
    ["easy", "What is the difference between INNER JOIN and LEFT JOIN?", [
      "Inner join returns only rows that match in both tables",
      "Left join returns every row from the left table, with nulls where the right has no match",
      "Left join is used to keep records that have no related row",
    ]],
    ["easy", "What are primary keys and foreign keys?", [
      "A primary key uniquely identifies a row and cannot be null",
      "A foreign key references a primary key in another table",
      "Foreign keys enforce referential integrity between tables",
    ]],
    ["easy", "What is the difference between WHERE and HAVING?", [
      "WHERE filters rows before grouping",
      "HAVING filters groups after aggregation",
      "Aggregate functions can be used in HAVING but not in WHERE",
    ]],
    ["medium", "What is a database index? What are the trade-offs of adding one?", [
      "A data structure, usually a B-tree, that speeds up lookups and sorting",
      "It avoids scanning the whole table for selective queries",
      "It costs extra storage and slows down inserts, updates and deletes",
      "Column order matters in a composite index",
    ]],
    ["medium", "Explain the ACID properties of a transaction.", [
      "Atomicity: all of the transaction happens or none of it",
      "Consistency: constraints hold before and after",
      "Isolation: concurrent transactions do not interfere",
      "Durability: committed data survives a crash",
    ]],
    ["medium", "What is normalization and when would you denormalize?", [
      "Organising tables to remove redundancy and update anomalies",
      "First, second and third normal forms remove repeating groups and partial or transitive dependencies",
      "Denormalise for read-heavy workloads or reporting to avoid expensive joins",
      "The cost is duplicated data that must be kept in sync",
    ]],
    ["hard", "A query is slow in production. How do you diagnose and optimise it?", [
      "Read the execution plan to find full scans, bad join order or sorts",
      "Add or adjust indexes to match the filter and join columns",
      "Rewrite the query: select fewer columns, avoid functions on indexed columns, fix N plus one patterns",
      "Check statistics, data volume, locking, and measure before and after",
    ]],
    ["hard", "Explain transaction isolation levels and the anomalies each one prevents.", [
      "Read uncommitted allows dirty reads",
      "Read committed prevents dirty reads but allows non-repeatable reads",
      "Repeatable read prevents non-repeatable reads but may allow phantoms",
      "Serializable prevents all of them at the cost of concurrency",
    ]],
    ["hard", "What are window functions? Give an example where one beats GROUP BY.", [
      "They compute a value across related rows without collapsing them",
      "Defined with OVER, with PARTITION BY and ORDER BY",
      "Examples: ROW_NUMBER, RANK, LAG, running totals",
      "Top N per group or a running total keeps row detail, which GROUP BY cannot do",
    ]],
  ],
  dsa: [
    ["easy", "What is the difference between an array and a linked list?", [
      "Arrays store elements contiguously and give constant-time access by index",
      "Linked lists store nodes with pointers and need a linear scan to reach an element",
      "Linked lists insert and delete in constant time at a known node, arrays need shifting",
    ]],
    ["easy", "What is Big O notation? Give the complexity of binary search.", [
      "It describes how time or space grows with input size, ignoring constants",
      "It usually expresses the worst case",
      "Binary search is logarithmic time on sorted data because it halves the range each step",
    ]],
    ["easy", "Explain the difference between a stack and a queue, with a use for each.", [
      "A stack is last in, first out; a queue is first in, first out",
      "Stacks are used for call stacks, undo and matching brackets",
      "Queues are used for scheduling and breadth-first search",
    ]],
    ["medium", "How does a hash map work and how are collisions handled?", [
      "A hash function maps a key to a bucket index",
      "Average lookup, insert and delete are constant time",
      "Collisions are handled with chaining or open addressing",
      "The table resizes when the load factor grows; the worst case is linear",
    ]],
    ["medium", "Compare breadth-first search and depth-first search.", [
      "Breadth-first uses a queue and explores level by level",
      "Depth-first uses a stack or recursion and goes deep first",
      "Breadth-first finds the shortest path in an unweighted graph",
      "Both run in time proportional to vertices plus edges; depth-first often uses less memory",
    ]],
    ["medium", "How would you detect a cycle in a linked list?", [
      "Use two pointers, one slow and one fast",
      "If they meet there is a cycle; if the fast one reaches the end there is none",
      "Linear time and constant extra space",
      "A hash set of visited nodes also works but uses linear space",
    ]],
    ["hard", "Explain dynamic programming. How do you recognise a problem that needs it?", [
      "It solves a problem by combining solutions to overlapping subproblems",
      "It needs optimal substructure and overlapping subproblems",
      "Implement top-down with memoisation or bottom-up with a table",
      "Define the state, the transition and the base cases",
    ]],
    ["hard", "How would you design a least recently used cache with constant-time get and put?", [
      "Combine a hash map with a doubly linked list",
      "The map gives constant-time access to a node",
      "The list keeps usage order: move a node to the front on access, evict from the tail",
      "Both operations are constant time",
    ]],
    ["hard", "How do you find the k-th largest element in an unsorted array efficiently?", [
      "Keep a min-heap of size k, giving n log k time",
      "Or use quickselect for linear average time",
      "Quickselect has a quadratic worst case unless the pivot is chosen well",
      "Sorting the whole array is simpler but costs n log n",
    ]],
  ],
  "system-design": [
    ["easy", "What is the difference between vertical and horizontal scaling?", [
      "Vertical scaling adds more power to one machine",
      "Horizontal scaling adds more machines",
      "Vertical is simple but has a ceiling and a single point of failure",
      "Horizontal needs load balancing and stateless services",
    ]],
    ["easy", "What does a load balancer do?", [
      "It distributes incoming requests across several servers",
      "It uses health checks to stop sending traffic to unhealthy servers",
      "It improves availability and lets you scale out",
      "Strategies include round robin and least connections",
    ]],
    ["easy", "What is caching and where can it be applied in a web application?", [
      "Storing the result of expensive work so it can be reused",
      "Layers include the browser, a CDN, an application cache and the database",
      "It reduces latency and load",
      "The hard parts are invalidation and stale data",
    ]],
    ["medium", "How would you design a URL shortener?", [
      "Generate a short unique key, for example base-62 of an id, and store the mapping",
      "A key-value store fits, and reads vastly outnumber writes",
      "Cache popular links and redirect with an HTTP 301 or 302",
      "Handle collisions, expiry, rate limiting and analytics",
    ]],
    ["medium", "Explain the CAP theorem with an example.", [
      "A distributed system cannot guarantee consistency, availability and partition tolerance together",
      "Partitions are unavoidable, so the real choice is consistency or availability during one",
      "A banking ledger prefers consistency; a social feed prefers availability",
    ]],
    ["medium", "When would you use a message queue between services?", [
      "To decouple services and process work asynchronously",
      "To absorb traffic spikes and retry failed work",
      "Consumers must be idempotent because delivery is at least once",
      "The cost is eventual consistency and more operational complexity",
    ]],
    ["hard", "Design a real-time chat system for millions of users.", [
      "Persistent connections such as WebSockets through a gateway layer",
      "A message broker or pub-sub to fan messages out across servers",
      "Store messages partitioned by conversation, with ordering and delivery acknowledgements",
      "Handle presence, offline delivery, and scale connections horizontally",
    ]],
    ["hard", "How would you design a rate limiter for a public API?", [
      "Choose an algorithm such as token bucket or sliding window",
      "Keep counters in a shared fast store so every instance agrees",
      "Key the limit by user, API key or IP, and return HTTP 429 with a retry hint",
      "Make the check atomic and decide what happens if the store is down",
    ]],
    ["hard", "How do you keep data consistent across microservices without distributed transactions?", [
      "Use the saga pattern with compensating actions",
      "Use the outbox pattern to publish events reliably with the database write",
      "Make consumers idempotent and accept eventual consistency",
      "Give each service its own data and avoid shared databases",
    ]],
  ],
  projects: [
    ["easy", "Walk me through a project you are proud of. What did it do and what was your part?", [
      "States the problem the project solved and who it was for",
      "Explains the candidate's own role and contribution",
      "Names the technology used and why",
      "Mentions the outcome or what was learned",
    ]],
    ["medium", "Describe the most difficult technical problem you hit in a project and how you solved it.", [
      "Describes a specific problem, not a general one",
      "Explains how the cause was investigated",
      "Explains the solution and the alternatives considered",
      "States the result and the lesson",
    ]],
    ["medium", "Tell me about a technical decision in a project that you would make differently today.", [
      "Names a concrete decision and its context",
      "Explains what went wrong or what it cost",
      "Says what they would do instead and why",
      "Shows reflection rather than blame",
    ]],
    ["hard", "How did you make sure one of your projects was reliable and maintainable?", [
      "Testing strategy and what was covered",
      "Error handling, logging or monitoring",
      "Code structure, reviews or documentation",
      "A concrete example of a failure that was caught or prevented",
    ]],
  ],
  behavioral: [
    ["easy", "Tell me about a time you had to learn a new technology quickly.", [
      "A specific situation and why it was urgent",
      "The steps taken to learn",
      "How it was applied",
      "The result",
    ]],
    ["easy", "Describe a time you worked in a team to deliver something.", [
      "The goal and the candidate's own role",
      "How the team coordinated",
      "A concrete contribution",
      "The outcome",
    ]],
    ["medium", "Tell me about a time you disagreed with a teammate. How did you handle it?", [
      "A specific disagreement described fairly",
      "Listening to the other view and using evidence",
      "How it was resolved",
      "What was learned about working with others",
    ]],
    ["medium", "Describe a time you missed a deadline or made a mistake. What did you do?", [
      "Owns the mistake without blaming others",
      "Explains how it was communicated and fixed",
      "States the impact honestly",
      "Explains what changed afterwards",
    ]],
    ["hard", "Tell me about a time you had to make a decision with incomplete information.", [
      "The situation and what was unknown",
      "How risk was assessed and options compared",
      "The decision and how it was made reversible or checked",
      "The outcome and the lesson",
    ]],
    ["hard", "Describe a situation where you had to push back on a requirement or a senior colleague.", [
      "The context and why pushing back mattered",
      "How the concern was raised respectfully with evidence",
      "The alternative that was proposed",
      "The outcome and the relationship afterwards",
    ]],
  ],
  hr: [
    ["easy", "Tell me about yourself.", [
      "A short, structured summary of background",
      "Relevant skills and experience",
      "What they are looking for and why this role fits",
      "Stays concise and professional",
    ]],
    ["easy", "Why are you interested in this role?", [
      "A reason connected to the role or the work",
      "A link to their own skills or goals",
      "Shows they understand what the role involves",
    ]],
    ["medium", "What are your strengths and one area you are working to improve?", [
      "A strength backed by a concrete example",
      "A genuine improvement area, not a disguised strength",
      "What they are actively doing about it",
    ]],
    ["medium", "Where do you see yourself in the next two to three years?", [
      "Realistic goals connected to the role",
      "The skills they want to grow",
      "Shows commitment to learning rather than a title",
    ]],
    ["hard", "How do you handle pressure and competing priorities?", [
      "A method for prioritising",
      "A specific example of using it",
      "How they communicate when something will slip",
      "The outcome",
    ]],
  ],
};

export const MOCK_QUESTIONS: SourceQuestion[] = MOCK_TOPICS.flatMap((topic) =>
  (BANK[topic.id] ?? []).map(([difficulty, text, expectedPoints], index) => ({
    id: `mock-${topic.id}-${String(index + 1).padStart(2, "0")}`,
    text,
    category: topic.category,
    topic: topic.id,
    difficulty,
    kind: topic.kind,
    expectedPoints,
  })),
);
