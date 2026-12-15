// Runnerless compiles this program to Wasm using its versioned SDK.
// Pull requests execute the trusted base revision of the program.
import {
  badge, BadgeSize, BadgeSource, checks, Delivery, jobs, operation,
  packages, policies, pulls, RegistryPublishRequest, release, repo, workflow,
} from "runnerless/v1";

const program = workflow()
  .titlePolicy()
  .use(badge("badge", BadgeSize.Medium, BadgeSource.SlowestJob))
  .use(release.please())
  .on("crate-publishing", ["workflow_run", "runnerless_completion"], publishCrates)
  .on("pull-request-policy", ["pull_request", "status", "runnerless_completion", "issue_comment"], validatePrPolicy);

export function configure(): void { program.configure(); }
export function run(): void { program.run(); }

function validatePrPolicy(d: Delivery): void {
  if (d.isPullRequest() && pulls.get().state == "open") policies.validate();
}

// GitHub builds verified Cargo upload bodies without registry credentials.
// Runnerless verifies the published release and relays them in dependency order.
function publishCrates(d: Delivery): void {
  if (d.isCompletion()) {
    const job = jobs.find("publish-git-zero");
    if (job.found) checks.report("crates.io", job.succeeded(), "crates.io publication: " + job.describe());
    return;
  }
  if (!d.workflowRunSucceeded(".github/workflows/publish-release.yml")) return;
  const version = repo.readText("version.txt", "head").trim();
  const tag = "v" + version;
  if (d.headRef != tag || !packages.releasePublished(tag, version)) return;
  const request = new RegistryPublishRequest(tag, version)
    .add("git-zero-core", "git-zero-core-" + version + ".cargo-upload")
    .add("git-zero-client", "git-zero-client-" + version + ".cargo-upload")
    .add("git-zero-server", "git-zero-server-" + version + ".cargo-upload")
    .add("git-zero", "git-zero-" + version + ".cargo-upload")
    .add("git-zero-rustix", "git-zero-rustix-" + version + ".cargo-upload");
  packages.crates(operation("publish-git-zero"), request);
}
