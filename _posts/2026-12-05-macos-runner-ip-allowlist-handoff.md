---
tags: Infrastructure
---

# Getting Source to a GitLab macOS Runner Without Cloning It

We recently enabled IP allow listing at work. It broke one thing: our GitLab-hosted macOS runners. Those runners come from a shared pool with no fixed IP range, so they can't go on the allow list, and GitLab doesn't offer a way around that for SaaS macOS runners.

We only have a couple of jobs that actually need macOS, not enough to justify running our own macOS infrastructure. So instead we worked around the one thing an allow-listed restriction breaks for a macOS runner: it can't talk to anything IP restricted, including our own GitLab instance, for cloning or for downloading job artifacts.

## The idea

Split the job in two.

The first job runs on a runner we already allow-list, one with normal network access. It packages the source into a tarball, uploads it to short-lived object storage (we used GCS), and signs a short-lived URL for it. That URL comes back to the pipeline as a variable, through a dotenv artifact report, which GitLab injects server-side rather than the job fetching it itself.

The macOS job never clones the repository at all. It sets `GIT_STRATEGY: none`, and its `before_script` just downloads the signed URL and unpacks it:

```bash
curl -fsSL "${SOURCE_URL}" | tar xz
```

Since the macOS runner never talks to our GitLab instance, it never needs to be on the allow list. The source only exists as a tarball with a lifetime measured in minutes, behind a storage lifecycle rule that deletes it afterward. It's never persisted anywhere the macOS runner can reach outside that one signed URL.

## Tradeoffs

- No `.git`, so jobs that need history or tags don't work with this.
- The signed URL is a bearer credential for as long as it's valid. Anyone who can read the job log or variables during that window can download the source.
- It only solves the clone and artifact-download problem. Any other outbound call the macOS job makes still has to go somewhere not IP restricted.
