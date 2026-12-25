import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	CMS_HOST_RELEASE_INPUTS,
	cmsHostReleaseFingerprint,
	cmsHostReleaseFromWorkspace,
} from "../../next.config";

const workspaceRoot = resolve(process.cwd(), "../..");
const readCmsHostReleaseInput = (
	file: (typeof CMS_HOST_RELEASE_INPUTS)[number],
) => readFileSync(resolve(workspaceRoot, file));

describe("CMS host release fingerprint", () => {
	it("is stable for identical host sources", () => {
		expect(cmsHostReleaseFingerprint(readCmsHostReleaseInput)).toBe(
			cmsHostReleaseFingerprint(readCmsHostReleaseInput),
		);
	});

	it.each(CMS_HOST_RELEASE_INPUTS)(
		"changes when host input %s changes",
		(changedFile) => {
			const baseline = cmsHostReleaseFingerprint(readCmsHostReleaseInput);
			const changedHost = cmsHostReleaseFingerprint((file) =>
				file === changedFile
					? Buffer.concat([
							readCmsHostReleaseInput(file),
							Buffer.from("\n/* changed */"),
						])
					: readCmsHostReleaseInput(file),
			);

			expect(changedHost).not.toBe(baseline);
		},
	);

	describe("from a workspace root", () => {
		it("fingerprints a complete source tree", () => {
			expect(cmsHostReleaseFromWorkspace(workspaceRoot)).toBe(
				cmsHostReleaseFingerprint(readCmsHostReleaseInput),
			);
		});

		it("returns undefined for a partial packaged tree instead of throwing", () => {
			// Mirrors the Linux packaged web sidecar: the web package keeps its
			// own src/ but the workspace root resolves to node_modules/, where
			// apps/web/app/layout.tsx and packages/contracts do not exist.
			const packagedRoot = mkdtempSync(join(tmpdir(), "od-cms-host-"));
			try {
				const keptInput = join(
					packagedRoot,
					"apps/web/src/components/touchpoint-component.ts",
				);
				mkdirSync(dirname(keptInput), { recursive: true });
				writeFileSync(keptInput, "export {};\n");

				expect(cmsHostReleaseFromWorkspace(packagedRoot)).toBeUndefined();
			} finally {
				rmSync(packagedRoot, { recursive: true, force: true });
			}
		});
	});
});
