import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

// Execute the checked-in program against bounded SDK responses. Only the host
// calls are substituted; the policy ordering and envelope checks are real code.
const source = stripTypeScriptTypes(readFileSync(new URL("../.runnerless-ci.ts", import.meta.url), "utf8"))
  .replace(/^import[\s\S]*?from "runnerless\/v1";\n/gm, "")
  .replace(/^export /gm, "");
const pull = { number: 54, state: "open" };

class Delivery {
  constructor(raw) {
    this.event = typeof raw.event === "string" ? raw.event : "";
    this.action = typeof raw.action === "string" ? raw.action : "";
    this.headRef = typeof raw.headRef === "string" ? raw.headRef : "";
    this.pullNumber = raw.pullNumber == null ? 0 : raw.pullNumber;
    this.workflowPath = typeof raw.workflowPath === "string" ? raw.workflowPath : "";
    this.conclusion = typeof raw.conclusion === "string" ? raw.conclusion : "";
  }
  isPullRequest() { return this.pullNumber !== 0; }
  isCompletion() { return this.event === "runnerless_completion"; }
  workflowRunSucceeded(workflowPath) {
    return this.event === "workflow_run" && this.action === "completed"
      && this.workflowPath === workflowPath && this.conclusion === "success";
  }
}

function execute({ event = "status", state = "open", number = pull.number } = {}) {
  const reports = [];
  let validations = 0, recipes = 0;
  const handlers = [];
  const wf = {
    titlePolicy() { return this; },
    use(recipe) { recipe.apply(this); return this; },
    on(_id, events, fn) { handlers.push({ events: [...events], fn }); return this; },
    configure() {},
    run() {
      recipes++;
      const delivery = new Delivery({ event, pullNumber: number });
      for (const h of handlers) {
        if (h.events.includes(delivery.event)) h.fn(delivery);
      }
    },
  };
  const noopRecipe = () => ({ apply() {} });
  const context = createContext({
    BadgeSize: { Medium: "medium" },
    BadgeSource: { SlowestJob: "slowest-job" },
    badge: noopRecipe,
    release: { please: noopRecipe },
    workflow: () => wf,
    operation: key => ({ key, dependencies: [], after() { return this; } }),
    RegistryPublishRequest: class { add() { return this; } },
    pulls: { get: () => ({ ...pull, state }) },
    policies: { validate() { validations++; } },
    checks: { report(name, passed, summary) { reports.push({ name, passed, summary }); } },
    jobs: { find: () => ({ found: false, status: "", succeeded: () => false, error: () => "", describe: () => "" }) },
    packages: { releasePublished: () => false, crates() {} },
    repo: { readText: () => "" },
  });
  runInContext(source, context);
  runInContext("configure(); run()", context);
  return { reports, validations, recipes };
}

test("PR and recovery deliveries regenerate title and commit policies without GPU reports", () => {
  for (const event of ["pull_request", "status", "runnerless_completion", "issue_comment"]) {
    const result = execute({ event });
    assert.equal(result.validations, 1, event);
    assert.equal(result.recipes, 1, event);
    assert.deepEqual(result.reports, [], "retired comparisons must not emit a merge gate");
  }
});

test("closed PRs and default-branch deliveries do not emit PR policies", () => {
  for (const options of [{ state: "closed" }, { number: null }]) {
    const result = execute(options);
    assert.equal(result.validations, 0);
    assert.equal(result.recipes, 1);
    assert.deepEqual(result.reports, []);
  }
});
