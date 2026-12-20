# Skills: credits

The skills in this folder are Itaca Technologies' adaptations, written for the Itaca standard and kept in the repository so every project gets the same version. They are based on these open-source skills, which are worth reading:

| Skill | Based on | License |
| --- | --- | --- |
| `plan` | Matt Pocock, [`grilling` and `domain-modeling`](https://github.com/mattpocock/skills) (a tree of decisions asked in rounds, each with a recommended answer; facts looked up, never asked; words and decisions written down as they're settled) · Anthropic, [`write-spec`](https://github.com/anthropics/knowledge-work-plugins/tree/main/product-management/skills/write-spec) | MIT · Apache-2.0 |
| `fix` | Matt Pocock, [`diagnosing-bugs`](https://github.com/mattpocock/skills) | MIT |
| `verify` | The Claude Code team, [how they think about verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) (a skill that runs the change, checks triggered by the diff, three rounds then a person, a change can't edit its own checks) | — |
| `security` | majejorex, [secdev `security-checklist` and `security-fix`](https://github.com/majejorex/secdev-suite) (controls with `file:line` evidence, refute pass, derived verdict), on OWASP ASVS 5.0 and API Security Top 10 2023. For full audits Itaca engineering uses Cloudflare's [`security-audit`](https://github.com/cloudflare/security-audit-skill), not shipped here | MIT |
| `migrate` | Itaca Technologies, from its migration playbook (the stack audit's steps 0–14), with the parallel run of Theo Browne's [`modernize`](https://github.com/t3dotgg/tstack); for a new stack version, the update model of [Copier](https://copier.readthedocs.io/en/stable/updating/) (regenerate the old and new template, three-way merge) and the "ratchet" of ESLint's [bulk suppressions](https://eslint.org/docs/latest/use/suppressions) and [Betterer](https://github.com/phenomnomnominal/betterer) (known problems never grow) | MIT |
| `status` | Itaca Technologies, for the Itaca OS (each kind of company information has one source; the project's page in Notion is written from the repository) | — |
| `coe-docs` | Itaca Technologies, for the Center of Excellence (CoE) in Ulises, where every project's documents live | — |
| `build-spec` | Theo Browne, [`full-send`](https://github.com/t3dotgg/tstack) (the person isn't watching; proof for every change; decide and list the decisions; ask only when blocked). Unlike it, the run stops before pushing or merging, and works from an approved spec | MIT |

Skills use the open [Agent Skills](https://agentskills.io/) format. Claude Code loads them automatically; other tools can read the `SKILL.md` files directly (see `AGENTS.md`).
