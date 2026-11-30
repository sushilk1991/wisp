import type { CoreApi } from "./types.ts";
import { parse } from "./validate.ts";
import { lint } from "./lint.ts";
import { createInstance } from "./instance.ts";

export { parse, lint, createInstance };

const _coreApiCheck: CoreApi = { parse, lint, createInstance };
void _coreApiCheck;
