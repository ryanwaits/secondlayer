---
"@secondlayer/shared": major
---

`INSTANCE_MODE` is strictly `oss` or `platform`. The `archive` alias is gone and resolves to `oss` like any other unknown value. `getDeclaredInstanceMode`, `DeclaredInstanceMode` and `isMeteredReads` are removed (and the `METERED_READS` override with them); use `getInstanceMode` and `isPlatformMode`.
