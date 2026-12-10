# Changelog

## [0.13.0](https://github.com/SeanLF/via-claude-code/compare/via-v0.12.0...via-v0.13.0) (2026-12-10)


### Features

* **relay:** print ACP v2 session updates, translating v1 harnesses ([7f7b8ec](https://github.com/SeanLF/via-claude-code/commit/7f7b8ecba28b406dc3dbfbd0cf2d3e0ee9ce8b56)), closes [#91](https://github.com/SeanLF/via-claude-code/issues/91)
* **relay:** speak ACP v2 to harnesses that do ([5ddf2e9](https://github.com/SeanLF/via-claude-code/commit/5ddf2e9444b1a7ba13f0b448a6e3bffa4acde9df)), closes [#91](https://github.com/SeanLF/via-claude-code/issues/91)
* **relay:** translate ACP v1 agent output into v2 session updates ([6a350b2](https://github.com/SeanLF/via-claude-code/commit/6a350b20d21b308e63768b88e1ba42b47ddee63a))
* **via:** pi runs through pi-acp, so it steers over ACP like the others ([3b962b8](https://github.com/SeanLF/via-claude-code/commit/3b962b8a6a66e01bc344a8bea495240d022be0a9)), closes [#11](https://github.com/SeanLF/via-claude-code/issues/11)
* **via:** read ACP v2 session updates alongside v1 ([f2fe037](https://github.com/SeanLF/via-claude-code/commit/f2fe037af45dfc310941d36db12c6937d40a1734)), closes [#91](https://github.com/SeanLF/via-claude-code/issues/91)
* **via:** the Muse CLI does the work as a via:muse agent ([8d680de](https://github.com/SeanLF/via-claude-code/commit/8d680de407a783ad5a0e0de535f3d426ac8e881f))


### Bug Fixes

* **relay:** a close that timed out in settle is not waited for again ([6fd952c](https://github.com/SeanLF/via-claude-code/commit/6fd952c232afc93c2ad969c49486c9ccd38e4aba))
* **relay:** a permission request is filled only from its own session's tool calls ([68f0a05](https://github.com/SeanLF/via-claude-code/commit/68f0a058814be0936433525dbe1ec23fb5f1e4f1))
* **relay:** a permission request that names its tool call by id alone shows that call ([f79071b](https://github.com/SeanLF/via-claude-code/commit/f79071ba2b6ea43c8cf84e3340d51f93db484a8b))
* **relay:** a ps that can't start doesn't throw out of the survivor check ([3f7982d](https://github.com/SeanLF/via-claude-code/commit/3f7982d1a255e46d127b3770b7bde32b1023f694))
* **relay:** an interrupt cancels the background work it leaves, where the agent allows ([d0386b6](https://github.com/SeanLF/via-claude-code/commit/d0386b618e76734f1dd0882039e6983e37be401f)), closes [#95](https://github.com/SeanLF/via-claude-code/issues/95)
* **relay:** the survivor warning sees processes in their own session ([68ee028](https://github.com/SeanLF/via-claude-code/commit/68ee0281eb7d326dcd6234602e5ca4d15d3bd65a)), closes [#112](https://github.com/SeanLF/via-claude-code/issues/112)
* **relay:** warn when a run's harness may leave processes behind ([435a901](https://github.com/SeanLF/via-claude-code/commit/435a9017ecf2e5d83aa0686a2df5b9617639d4b4)), closes [#95](https://github.com/SeanLF/via-claude-code/issues/95)
* **via:** a caller's throw mid-step reaches it as its own error ([dd3fa9f](https://github.com/SeanLF/via-claude-code/commit/dd3fa9f3469b919777b54fdc82684d44bbb64429))
* **via:** a config option the harness lacks shows its warning ([9d4898b](https://github.com/SeanLF/via-claude-code/commit/9d4898b67cc948bcc00119998f1d95dc9924357f)), closes [#68](https://github.com/SeanLF/via-claude-code/issues/68)
* **via:** a forgotten agent's turn doesn't write its record back to the store ([1fa44fd](https://github.com/SeanLF/via-claude-code/commit/1fa44fd1b92db92a99c30ab96ee508a7353c7572))
* **via:** a harness tool call still running after 15 minutes ends its step and waits on in the next ([#78](https://github.com/SeanLF/via-claude-code/issues/78)) ([586b0eb](https://github.com/SeanLF/via-claude-code/commit/586b0eb8fd0db16a000604f5ffc5ba629949d551))
* **via:** a new pi agent with no session yet isn't offered for opening ([56d4a92](https://github.com/SeanLF/via-claude-code/commit/56d4a929655bbd7edd8d019488d425db748d2890))
* **via:** a pi dialog is recognised by its kind, so a confirm with no message reads as a question ([f45c43d](https://github.com/SeanLF/via-claude-code/commit/f45c43d04d8aa71618214bcbf98db480c9f49154))
* **via:** a pi extension's dialog shows its message and every choice ([e9e7d2a](https://github.com/SeanLF/via-claude-code/commit/e9e7d2a46f0f55b8fb1d069a83bcd9f89dcd1231)), closes [#110](https://github.com/SeanLF/via-claude-code/issues/110)
* **via:** a pi select reads as a question, and only pi's dialogs carry a message ([68bc925](https://github.com/SeanLF/via-claude-code/commit/68bc9258f731a3ee3d4de144c56a0b352177f40c))
* **via:** a pi-constructor prompt line is refused as an unknown key ([3eb45be](https://github.com/SeanLF/via-claude-code/commit/3eb45be2693175ccee5c0d371b8f90af636e2299))
* **via:** a question asked from inside a running harness call is shown at once ([ebeef9e](https://github.com/SeanLF/via-claude-code/commit/ebeef9e47ceca68f1dcd38330ffc8806c5745715))
* **via:** a resume from a fresh session or a forget mid-start keeps a forgotten agent gone ([2a6f3f7](https://github.com/SeanLF/via-claude-code/commit/2a6f3f72da2746198c09ad1486c0c452a6874e55))
* **via:** a run that can't be followed says what failed and why ([4e2a272](https://github.com/SeanLF/via-claude-code/commit/4e2a272a98bfb7e2d087a7fd18b57d3c371e49d6)), closes [#95](https://github.com/SeanLF/via-claude-code/issues/95)
* **via:** a second question asked during the same harness call is shown too ([b190a0f](https://github.com/SeanLF/via-claude-code/commit/b190a0f674cfea9dcb6e8aa702a4481e0ed50dff)), closes [#113](https://github.com/SeanLF/via-claude-code/issues/113)
* **via:** a turn on an agent forgotten in another session says so instead of resuming it ([b2ee121](https://github.com/SeanLF/via-claude-code/commit/b2ee1219c54eeda143a414edcf7a46d6e1e19ab1)), closes [#76](https://github.com/SeanLF/via-claude-code/issues/76)
* **via:** an install that loses the replace race to a finished one uses it ([3bf591c](https://github.com/SeanLF/via-claude-code/commit/3bf591c86ee05a30a56aa521682da37ec591364b))
* **via:** delegated agents run in your mode, each harness's own ([#123](https://github.com/SeanLF/via-claude-code/issues/123)) ([fb723bc](https://github.com/SeanLF/via-claude-code/commit/fb723bc520b2a17bf43a050987e166cb8a7541a9))
* **via:** no write brings back the record of an agent forgotten elsewhere ([d0c6ace](https://github.com/SeanLF/via-claude-code/commit/d0c6acecbb5f997ccead528e4dbd5b4071658c80))
* **via:** only pi-acp's own dialogs read as a pi question ([7ede9a4](https://github.com/SeanLF/via-claude-code/commit/7ede9a47e4dbbbb0e46d2605e5ccc6cfd0d64060))
* **via:** only pi's questions use a dialog's kind and message ([9b336e8](https://github.com/SeanLF/via-claude-code/commit/9b336e839682eb3368ac8271ebc7c43e55ed7eda))
* **via:** pi over ACP keeps shell output, drops its banner, asks before extension dialogs and resumes old agents ([56ed42f](https://github.com/SeanLF/via-claude-code/commit/56ed42f8d6d8de90848a502572f9fa94e4c2e35e))
* **via:** pi's shell rows keep all their output, and a pi agent with no session starts fresh ([64dfae5](https://github.com/SeanLF/via-claude-code/commit/64dfae51f91c203959dff72ba188a2fd096c1d43))
* **via:** the description says via-help is a prompt to send, not a command to run ([#86](https://github.com/SeanLF/via-claude-code/issues/86)) ([39fa1d6](https://github.com/SeanLF/via-claude-code/commit/39fa1d665ceab09b4c6ae81739501d532281f818))
* **via:** two sessions installing the same codex-acp at once each stage their own folder ([b8fc5c8](https://github.com/SeanLF/via-claude-code/commit/b8fc5c88d8aa47fc35505c4683a845d22a0d5ad0)), closes [#79](https://github.com/SeanLF/via-claude-code/issues/79)

## [0.12.0](https://github.com/SeanLF/via-claude-code/compare/via-v0.11.0...via-v0.12.0) (2026-11-30)


### ⚠ BREAKING CHANGES

* **via:** an install from the old marketplace, via@claude-code-subagent-harnesses, gets no more updates. Move it: claude plugin uninstall via@claude-code-subagent-harnesses, claude plugin marketplace remove claude-code-subagent-harnesses, then claude plugin install via --marketplace SeanLF/via-claude-code, and set via's settings in /config again. Agents started before the move can't be continued after it. ([f6251fb](https://github.com/SeanLF/via-claude-code/commit/f6251fb2f6f8d7db47052dec9ddb972558429ee5))
* **via:** via keeps its files (Codex's adapter, messages to running agents, VIA_TRACE traces) in its Claude Code plugin data folder, which uninstalling via deletes. It no longer reads ~/.claude/via, so Codex's adapter installs again on first use, and you can delete that folder. ([c9c6fe7](https://github.com/SeanLF/via-claude-code/commit/c9c6fe744968f14dd7e3ec51ed822f7dfc0369af))

### Features

* **via:** Claude has an agents tool for via's 50 most recent agents: list them, open one in its harness's own UI, or forget one. Forget deletes the harness's session for good, except Codex, which archives it; it refuses agy and pi agents. ([f4d2efb](https://github.com/SeanLF/via-claude-code/commit/f4d2efbf7629ff7bdcca545c5b70ff8949523258))
* **via:** each Claude Code permission mode means the same for every harness, never more than you gave Claude. In bypass mode agy now runs without its sandbox, so its commands can reach files like ~/.kube. In accept-edits and auto modes it uses agy's own modes of those names. Codex and OpenCode are unchanged. ([48c3601](https://github.com/SeanLF/via-claude-code/commit/48c36011311ab56282c491280f93e97478c4eb5c))


### Bug Fixes

* **via:** a main model Claude Code doesn't know, such as a gateway's claude-sonnet-latest, keeps its own context window. via's raised window used to reach it too, at a billion tokens, so it never auto-compacted. ([cf064a5](https://github.com/SeanLF/via-claude-code/commit/cf064a5d3a8537c82382c7a80861ca763b621eb2))
* **via:** a Codex adapter install that was cut off halfway is installed again, instead of being run as it is. ([c9c6fe7](https://github.com/SeanLF/via-claude-code/commit/c9c6fe744968f14dd7e3ec51ed822f7dfc0369af))
* **via:** a lost session is now also read from ACP's error code, not only from the error's wording, so a harness that refuses it with -32002 (agy does since 1.5.20) gets via's message, and your next message starts a new session. ([f551994](https://github.com/SeanLF/via-claude-code/commit/f5519940bad5fe8f95247d64c76575d71a8896c5))
* **via:** via asks Node whether it runs TypeScript, so Node 23.0 to 23.5, which can't, gets a clear message instead of a failed run. ([baa5382](https://github.com/SeanLF/via-claude-code/commit/baa5382b7491d0fb2c732f795963506df8ea6ca3))
* **via:** Codex's adapter, codex-acp, is 2.12.1, up from 2.10.0. ([cf064a5](https://github.com/SeanLF/via-claude-code/commit/cf064a5d3a8537c82382c7a80861ca763b621eb2))

## [0.11.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.10.0...via-v0.11.0) (2026-11-24)


### Features

* **via:** a harness's question is asked in Claude Code's question dialog, and can go to the main agent ([194febf](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/194febf28b760e47f81369cdc8bc06f9ee6a281f))
* **via:** a new harness session is named after its via agent, where the agent can retitle one ([7b0509f](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/7b0509fda40ed5c49faeaddecbf117b8b6a83b86))
* **via:** agy runs over ACP, through the relay Codex and OpenCode use ([babca6c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/babca6c216ccebc81165f96ac9c1c9ec74b7646c))
* **via:** VIA_TRACE writes a trace of each relay run; Biome holds tests to the Tests bar ([8e3d06c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/8e3d06c123a4040f55234abdf69ddbf35f990e7b))


### Bug Fixes

* deliver child completions during parent tools ([#27](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/27)) ([47b0b1d](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/47b0b1d37cd970d307c21f566ae16adc66aef5b3))
* **via:** a group of via steps is one counted line from its first call, so it no longer changes height ([f360498](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/f360498ec54f13c6cea36cb1111934c5a9256fcd))
* **via:** a harness command longer than ten seconds is reported, not denied ([ba3f25d](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/ba3f25d7ff0a4c10f9e0d86541600b47d361a99f))
* **via:** a long Codex question shows whole, not cut at its field's title ([7f36eee](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/7f36eeef664e8b612ec6a375ea6bf3621d79a507))
* **via:** an image path in a prompt is checked and read through one open file ([0934cac](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/0934cac55846d40df8d22363c153ca059e7ccd2b))
* **via:** an interrupt stops the commands of the step it cuts off ([#58](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/58)) ([5838e5a](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/5838e5ab1447bfae3d47d23368e1b43abe73d0f5))
* **via:** Codex runs on codex-acp 2.10.0; CI tests Codex 0.172.0 and OpenCode 2.4.1 ([4fc914b](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/4fc914b634e1df2b3e34ee7b1cd70e42926b56e6))
* **via:** Codex runs on codex-acp 2.9.0, the relay on ACP SDK 2.9.1 ([4ae5300](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/4ae5300be03a8a1632ea0f7117615d0d749279d9))

## [0.10.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.9.0...via-v0.10.0) (2026-11-17)


### Features

* **via:** a config line sets a harness's own session option, such as Codex's fast mode ([dc3e2aa](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/dc3e2aa0f24e73165dba5d3f40024e700dfbad7e))
* **via:** a harness's questions reach you in Claude Code's own form ([4fad16c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/4fad16cf569a221fae3520c8d9e995e46bfdd151))
* **via:** Codex runs with full access in bypass mode, as Claude Code itself does ([c2c4466](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/c2c446632585bf40df8367a4b1d51815b9102719))
* **via:** nested agents show thinking and plan updates, through the shared step writer ([#54](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/54)) ([e0c5751](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/e0c5751567f16f54e2a0f0ab10a2855df9f94601))


### Bug Fixes

* **via:** a Codex subagent's task is its nested agent's prompt; a follow-up while it works is a row in its view ([761c3e0](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/761c3e09714d7ed479429cbd0a56842c4969c0c9))
* **via:** a config line sets only options that tune the model, refusing the rest ([c8144fd](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/c8144fd9df435b1003e5d772a195738c8dee95ec))
* **via:** a harness's images, audio, resources and links reach Claude as Claude Code words them ([e4f36d4](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/e4f36d440e47f02f08ca40ee5b0911e465237a13))
* **via:** a harness's warning follows its answer, apart from it, not inside it ([828d81d](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/828d81de8b3bb0e3d724ab6dfe77369f0010d499))
* **via:** a message to a subagent is said once it is whole, and its images are saved ([3e6f348](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/3e6f348bf8086673f939d2f90647dc8cb5144b6a))
* **via:** a refused config line on an agent with no model-tuning options says so ([6b6cad5](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/6b6cad533eac3a2cc78b5cc35e1271803ee5018e))
* **via:** a refused model, mode or config option keeps the harness's reason ([db3de22](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/db3de22347ed7115982ab440e4b17796bfd919ef))
* **via:** a refused or limit-stopped ACP run says so instead of signing ([#53](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/53)) ([7625232](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/7625232bc607668707df81b55a746641a9245db4))
* **via:** a run that ends or is stopped closes its ACP session, for an agent that can close one ([f4a2655](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/f4a2655c094a02667a66e8f4771f63b48e968c79))
* **via:** agy's tool steps are calls to the step tool, with their output; the dead status line goes ([d243076](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/d24307612c56b6bef407b4121c524d8e24ad4efa))
* **via:** an auto-mode agent hands back what via says before running it ([daa3e84](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/daa3e848493cf4808551fbe93d9f4835eb2f323d))
* **via:** Codex and OpenCode take the thinking levels each model offers, not via's lists ([12b8927](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/12b8927f408d04397c8ce4e0e294f02981e31e46))
* **via:** Codex runs on codex-acp 2.7.0, not its preview ([3978d2e](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/3978d2e4aa7226ce0dd90eda611834e8e503c5ea))
* **via:** hooks describe the harness types they read; a check keeps those copies honest ([#55](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/55)) ([809b869](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/809b8697800c4c8fd3c5fc17b091d701acaa518f))

## [0.9.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.8.1...via-v0.9.0) (2026-11-11)


### Bug Fixes

* keep quiet nested agents in via ([#24](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/24)) ([2ad040c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/2ad040cfe2a47184355a5ae890701dd86b39632c))
* **via:** a nested agent in a new process answers its saved report or the cut-off, never the model ([#46](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/46)) ([26f00a7](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/26f00a740fb99bf9bd0802fb37d2a184a81a278e))
* **via:** an answer said before the run's last call is said again at the end ([#48](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/48)) ([3974216](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/39742165ff8a974349c7921c708218b8a147eeec))


### Code Refactoring

* **via:** one stored record per agent, one replay path, one step writer ([#49](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/49)) ([d40e327](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/d40e327836668f7800a6d563a9ef29407de68500))

## [0.8.1](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.8.0...via-v0.8.1) (2026-11-02)


### Bug Fixes

* **via:** a step's and a nested child's waits run as bounded engine nouns ([#41](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/41)) ([c088c91](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/c088c914619150573cf6794dd019fa85e368277a))

## [0.8.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.7.0...via-v0.8.0) (2026-10-28)


### Features

* a harness's own subagents show as agents nested under the via agent ([b612672](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/b61267254ade8c88b00cb845272efeb0c03eca3e))


### Bug Fixes

* a message typed into a running via agent's view reaches its harness ([118f9e2](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/118f9e261fe7f6977e4f94fed3502d47011f8d10))
* via agents survive a session sent to the background, and a refused model gets a did-you-mean ([a83205c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/a83205ce420810306541c2e20d6a35aa0d269bde))

## [0.7.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.6.0...via-v0.7.0) (2026-10-26)


### Features

* via agents run as the harness's model, show its compactions, and list the models it offers ([de199ef](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/de199efbbd98980866159b3953c91707a0737efb))

## [0.6.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.5.1...via-v0.6.0) (2026-10-26)


### Features

* pi subagents show native tool rows, diffs and command output ([7e78f3c](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/7e78f3c32965654720d0142b9cc298485b14c128))

## [0.5.1](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.5.0...via-v0.5.1) (2026-10-26)


### Bug Fixes

* Esc on a via agent stops its harness, not only the wait ([3ccfd8a](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/3ccfd8a7e393cc2006191e2a22af352ef940f593)), closes [#9](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/9)
* the relay declares no plan capability, so a Codex markdown plan shows as text ([f97a9b7](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/f97a9b741d98d7620635b247763c0cdd741d4ce7)), closes [#13](https://github.com/SeanLF/claude-code-subagent-harnesses/issues/13)

## [0.5.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.4.1...via-v0.5.0) (2026-10-25)


### Features

* harness tool calls fold into one line, as Claude Code folds its own ([1bebbab](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/1bebbab001b9258a6b866892c09c4282a3705677))

## [0.4.1](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.4.0...via-v0.4.1) (2026-10-25)


### Bug Fixes

* via agents work in team mode, and the ACP parser is typed against the SDK and skips malformed content ([2253f86](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/2253f86dbe2e62be0f1f785f4ae9c91f7b6f0252))

## [0.4.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.3.0...via-v0.4.0) (2026-10-25)


### Features

* Codex and OpenCode subagents show native tool rows, Claude Code's own summary, command output, diffs and images ([c36a2e0](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/c36a2e0ecc1c5fd58b2d5c22ddb2212890a39883))

## [0.3.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.2.1...via-v0.3.0) (2026-10-24)


### Features

* a message to a running Codex or OpenCode agent reaches it at its next step ([230327b](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/230327b48dc7928bb2608898991269fc3113d5e3))

## [0.2.1](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.2.0...via-v0.2.1) (2026-10-24)


### Bug Fixes

* via-help, agent descriptions and SendMessage say Codex and OpenCode read a message after their current answer, not mid-run ([0a8282f](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/0a8282f87b64d10a37ee959d83eb60a47c37fd7e))

## [0.2.0](https://github.com/SeanLF/claude-code-subagent-harnesses/compare/via-v0.1.0...via-v0.2.0) (2026-10-24)


### Features

* via runs Codex, Antigravity, OpenCode and pi as native Claude Code subagents ([7d5568d](https://github.com/SeanLF/claude-code-subagent-harnesses/commit/7d5568dfb394903fd13f9034f7c4ce278b64bbc1))
