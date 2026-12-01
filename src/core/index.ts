import type { CoreApi, InstanceOptions, WispDoc, WispInstance } from "./types.ts";
import { parse } from "./validate.ts";
import { lint } from "./lint.ts";
import { createInstance as createEngineInstance, rigBones, rigConstraints } from "./instance.ts";

/**
 * The engine's instance, plus the optional inspection methods tools use: `bones()` and
 * `constraints()` (SPEC §22.6). The web player is built on the bare engine and leaves them out.
 */
function createInstance(doc: WispDoc, opts?: InstanceOptions): WispInstance {
  const inst = createEngineInstance(doc, opts);
  inst.bones = () => rigBones(inst);
  inst.constraints = () => rigConstraints(inst);
  return inst;
}

export { parse, lint, createInstance };

const _coreApiCheck: CoreApi = { parse, lint, createInstance };
void _coreApiCheck;
