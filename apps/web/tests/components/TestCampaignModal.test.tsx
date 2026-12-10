// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { StrictMode } from "react";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CampaignHostGlobal = typeof globalThis & {
	__openDesignCampaignTestHost?: unknown;
};
vi.mock("@open-design/host", () => ({
	OPEN_DESIGN_HOST_VERSION: 2,
	getOpenDesignHost: () =>
		(globalThis as CampaignHostGlobal).__openDesignCampaignTestHost,
}));

import { ProductionCampaignModal } from "../../src/components/ProductionCampaignModal";
import {
	clearTestRuntimeSession,
	isSelectedTestCampaignDecision,
	setTestRuntimeSession,
	type TestDecision,
	type TestCampaignPlacement,
	TestCampaignModal,
	TestTouchpointMount,
	useTestRuntime,
} from "../../src/components/TestCampaignModal";
import * as campaignNavigation from "../../src/components/touchpoint-navigation";
import * as touchpointComponent from "../../src/components/touchpoint-component";
import { OpenDesignTouchpointElement } from "../../src/components/touchpoint-component";

const digest = (value: string) =>
	`sha256:${createHash("sha256").update(value).digest("hex")}`;
const entryModule =
	"export function mount(root) { root.textContent = 'Verified campaign'; return root; }";
const manifest = {
	formatVersion: 2 as const,
	runtimeKind: "web-component" as const,
	runtimeApiVersion: 1 as const,
	platformWrapperVersion: "vela-touchpoint-wrapper-v1" as const,
	sdkVersion: "vela-touchpoint-sdk-v1" as const,
	contentLine: "test",
	placements: [
		{
			key: "opend.home.campaign-modal" as const,
			entry: "component.js",
			resources: [],
			locales: ["en-US"],
			requiredCapabilities: ["close"],
			staticActions: [],
		},
	],
	resources: ["component.js"],
	images: [],
};
const content = {
	id: "version-1",
	placementKey: "opend.home.campaign-modal",
	locale: "en-US",
	manifestHash: digest(JSON.stringify(manifest)),
	entryPath: "component.js",
	entryDigest: digest(entryModule),
	entryModule,
	resources: [
		{
			path: "component.js",
			digest: digest(entryModule),
			bytes: btoa(entryModule),
		},
	],
	runtime: {
		kind: "web-component" as const,
		apiVersion: 1 as const,
		wrapperVersion: "vela-touchpoint-wrapper-v1" as const,
		sdkVersion: "vela-touchpoint-sdk-v1" as const,
	},
	buildIdentity: { fingerprint: "fixed" },
	manifest,
};
function runtime(contentValue: unknown = content) {
	const context = {
		deploymentId: "deployment-1",
		scenario: "realtime" as const,
		updatedAt: "2030-01-01T00:00:00.000Z",
	};
	return { activityId: "activity-1", snapshotHash: "sha256:test-snapshot", artifactHash: "sha256:test-artifact", manifestHash: content.manifestHash, deploymentId: "deployment-1", placementKey: "opend.home.campaign-modal", requiredCapabilities: ["close"], staticActions: [], serverTime: "2030-01-01T00:00:00.000Z", authorizationExpiresAt: "2030-01-01T00:01:00.000Z", startsAt: "2029-12-31T23:00:00.000Z", endsAt: "2030-01-01T01:00:00.000Z", testContext: { ...context, scheduleState: "active" as const }, content: contentValue, };
}
function authorizeMount(decision: TestDecision) {
	setTestRuntimeSession({
		selectionKey: "standalone-test",
		deployment: { id: decision.deploymentId ?? "", activityId: decision.activityId ?? "", snapshotHash: decision.snapshotHash, snapshot: { contentVersionId: decision.content.id, manifestHash: decision.manifestHash ?? "", artifactHash: decision.artifactHash ?? "", placementKeys: [decision.placementKey as TestCampaignPlacement] } },
		context: decision.testContext,
		decisions: new Map<TestCampaignPlacement, TestDecision>([[decision.placementKey as TestCampaignPlacement, decision]]),
		isAuthorized: () => true,
	});
}
function fetches(response: Record<string, unknown> = runtime()) {
	return vi.fn(
		async (url: string) =>
			new Response(
				JSON.stringify(
					url.includes("deployments")
						? {
								deployments: [
									{
										id: "deployment-1",
										activityId: "activity-1",
										snapshotHash: "sha256:test-snapshot",
										snapshot: {
											contentVersionId: content.id,
											manifestHash: content.manifestHash,
											artifactHash: "sha256:test-artifact",
											placementKeys: ["opend.home.campaign-modal"],
										},
									},
								],
							}
						: url.includes("context") ? runtime().testContext : response,
				),
				{ status: 200 },
			),
	);
}

const allTestPlacements = [
	"opend.home.account-badge",
	"opend.home.campaign-modal",
	"opend.home.hover-entry",
	"opend.home.hover-layer",
] as const;
const allTestManifest = {
	formatVersion: 2 as const,
	runtimeKind: "web-component" as const,
	runtimeApiVersion: 1 as const,
	platformWrapperVersion: "vela-touchpoint-wrapper-v1" as const,
	sdkVersion: "vela-touchpoint-sdk-v1" as const,
	contentLine: "four-placement-test",
	placements: allTestPlacements.map((key) => ({
		key,
		entry: `${key.split(".").at(-1)}.js`,
		resources: [],
		locales: ["zh-CN"],
		requiredCapabilities:
			key === "opend.home.campaign-modal"
				? ["close", "static-action"]
				: key === "opend.home.account-badge"
					? ["static-action"]
					: ["hover", "static-action"],
		staticActions: [],
	})),
	resources: allTestPlacements.map((key) => `${key.split(".").at(-1)}.js`),
	images: [],
};
function fourPlacementContent(
	placementKey: (typeof allTestPlacements)[number],
) {
	const entryPath = `${placementKey.split(".").at(-1)}.js`;
	const module =
		"export function mount(root) { root.textContent = 'Verified campaign'; return root; }";
	return {
		...content,
		id: "version-four-placement",
		placementKey,
		locale: "zh-CN",
		manifest: allTestManifest,
		manifestHash: digest(JSON.stringify(allTestManifest)),
		entryPath,
		entryDigest: digest(module),
		entryModule: module,
		resources: [
			{ path: entryPath, digest: digest(module), bytes: btoa(module) },
		],
	};
}
function TestRuntimeProbe() {
	const runtime = useTestRuntime();
	return (
		<output
			data-testid="test-runtime-decision-count"
			data-selected={runtime?.deployment.id ?? ""}
		>
			{runtime?.decisions.size ?? 0}
		</output>
	);
}
function TestCampaignHarness({
	authenticated,
	sessionSubject = "account-a",
}: {
	authenticated: boolean;
	sessionSubject?: string | null;
}) {
	return (
		<>
			<TestCampaignModal
				authenticated={authenticated}
				sessionSubject={sessionSubject}
			/>
			<ProductionCampaignModal
				authenticated={authenticated}
				sessionSubject={sessionSubject ?? null}
			/>
		</>
	);
}
beforeEach(() => {
	// jsdom cannot import the verified Blob entry. The modal is presented only
	// once content has mounted, so stand in for a successful mount as the
	// Production suite does; cases that exercise mount failures override it.
	vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockImplementation(
		async function (this: OpenDesignTouchpointElement) {
			this.shadowRoot?.replaceChildren(
				document.createTextNode("Verified campaign"),
			);
		},
	);
	window.history.replaceState(null, "", "/?cmsTestControls=1");
	(globalThis as CampaignHostGlobal).__openDesignCampaignTestHost = {
		version: 2,
		client: { type: "desktop" },
	};
});
afterEach(() => {
	window.history.replaceState(null, "", "/");
	delete (globalThis as CampaignHostGlobal).__openDesignCampaignTestHost;
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	clearTestRuntimeSession();
});
describe("TestCampaignModal", () => {
	it("is default-deny without the real desktop host", () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		render(<TestCampaignModal authenticated={false} />);
		expect(screen.queryByTestId("touchpoint-test-selector")).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});
	it("starts one realtime context request when a Test activity is selected", async () => {
		const fetchMock = fetches();
		vi.stubGlobal("fetch", fetchMock);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await screen.findByRole("dialog");
		expect(fetchMock).toHaveBeenCalledWith("/api/touchpoints/test-runtime/context", expect.objectContaining({ body: JSON.stringify({ deploymentId: "deployment-1", scenario: "realtime" }) }));
		expect(fetchMock.mock.calls.filter(([url]) => url.includes("/context")).length).toBe(1);
	});
	it("uses the selected Test decision to create a v2 ShadowRoot custom element, never iframe or webview", async () => {
		vi.stubGlobal("fetch", fetches());
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await screen.findByRole("dialog");
		expect(
			screen
				.getByTestId("campaign-custom-element")
				.querySelector("opend-touchpoint")?.shadowRoot,
		).not.toBeNull();
		expect(document.querySelector("iframe,webview")).toBeNull();
	});
	it("cleans host scroll lock and restores focus after Escape", async () => {
		const trigger = document.createElement("button");
		document.body.append(trigger);
		trigger.focus();
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign",
			resourceUrls: new Map(),
			dispose: vi.fn(),
		} as never);
		vi.spyOn(
			OpenDesignTouchpointElement.prototype,
			"mount",
		).mockResolvedValue();
		vi.stubGlobal("fetch", fetches());
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await screen.findByRole("dialog");
		await waitFor(() => expect(document.body).toHaveAttribute("data-web-modal-scroll-lock"));
		expect(document.documentElement.style.overflow).toBe("hidden");
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.body.style.overflow).toBe("");
		expect(document.documentElement.style.overflow).toBe("");
		expect(document.activeElement).toBe(trigger);
		trigger.remove();
	});
	it("SDK requestClose clears the active decision and disposes its custom element", async () => {
		const { OpenDesignTouchpointElement } = await import(
			"../../src/components/touchpoint-component"
		);
		let requestClose: (() => void) | undefined;
		const mount = vi
			.spyOn(OpenDesignTouchpointElement.prototype, "mount")
			.mockImplementation(
				async (_entry, _digest, _context, _resources, _actions, options) => {
					requestClose = options?.requestClose;
				},
			);
		const dispose = vi.spyOn(OpenDesignTouchpointElement.prototype, "dispose");
		vi.stubGlobal("fetch", fetches());
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await screen.findByRole("dialog");
		await waitFor(() => expect(requestClose).toBeTypeOf("function"));
		requestClose?.();
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.body.style.overflow).toBe("");
		expect(document.documentElement.style.overflow).toBe("");
		expect(dispose).toHaveBeenCalled();
		mount.mockRestore();
		dispose.mockRestore();
	});
});

describe("CMS modal host cleanup", () => {
	it("holds the host scroll lock until every concurrent CMS modal releases it", async () => {
		const { lockWebTouchpointModalScroll } = await import(
			"../../src/components/touchpoint-component"
		);
		const releaseFirst = lockWebTouchpointModalScroll();
		const releaseSecond = lockWebTouchpointModalScroll();
		expect(document.body).toHaveAttribute("data-web-modal-scroll-lock");
		expect(document.documentElement.style.overflow).toBe("hidden");
		releaseFirst();
		expect(document.body).toHaveAttribute("data-web-modal-scroll-lock");
		expect(document.documentElement.style.overflow).toBe("hidden");
		releaseSecond();
		expect(document.body.style.overflow).toBe("");
		expect(document.documentElement.style.overflow).toBe("");
	});
});

describe("TestCampaignModal host guards", () => {
	it("keeps a recorded Test activity closed without a replay button or clearing impression history", async () => {
		const subject = "explicit-test-replay";
		const key = `touchpoint-displayed:v1:${subject}:activity-1`;
		localStorage.setItem(key, "1");
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({ entryUrl: "blob:test", resourceUrls: new Map(), dispose: vi.fn() } as never);
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockResolvedValue();
		const decision = runtime() as TestDecision;
		authorizeMount(decision);
		render(<ProductionCampaignModal authenticated sessionSubject={subject} />);
		expect(screen.queryByRole("button", { name: "Reopen test activity" })).toBeNull();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(localStorage.getItem(key)).toBe("1");
		localStorage.removeItem(key);
	});

	it("shows an authorized Test activity once and never offers replay after closing or remounting", async () => {
		const subject = "no-home-test-replay";
		const key = `touchpoint-displayed:v1:${subject}:activity-1`;
		localStorage.removeItem(key);
		vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign", resourceUrls: new Map(), dispose: vi.fn(),
		} as never);
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockResolvedValue();
		authorizeMount(runtime() as TestDecision);
		const view = render(<ProductionCampaignModal authenticated sessionSubject={subject} />);
		await screen.findByRole("dialog");
		await waitFor(() => expect(localStorage.getItem(key)).toBe("1"));
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(screen.queryByRole("button", { name: "Reopen test activity" })).toBeNull();
		view.unmount();
		render(<ProductionCampaignModal authenticated sessionSubject={subject} />);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.queryByRole("button", { name: "Reopen test activity" })).toBeNull();
		expect(localStorage.getItem(key)).toBe("1");
		localStorage.removeItem(key);
	});

	it("closes a recorded open modal on a direct replacement deployment of the same activity", async () => {
		const subject = "direct-redeployment-account";
		const storageKey = `touchpoint-displayed:v1:${subject}:activity-1`;
		localStorage.removeItem(storageKey);
		vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({
			length: 1,
		} as DOMRectList);
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign",
			resourceUrls: new Map(),
			dispose: vi.fn(),
		} as never);
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockResolvedValue();
		const firstDecision = runtime() as TestDecision;
		authorizeMount(firstDecision);
		render(<ProductionCampaignModal authenticated sessionSubject={subject} />);
		await screen.findByRole("dialog");
		await waitFor(() => expect(localStorage.getItem(storageKey)).toBe("1"));

		act(() => authorizeMount({
			...firstDecision,
			deploymentId: "deployment-2",
			testContext: { ...firstDecision.testContext, deploymentId: "deployment-2" },
		}));
		expect(screen.queryByRole("dialog")).toBeNull();
		localStorage.removeItem(storageKey);
	});

	it("refreshes close-control availability when a shadow control becomes enabled", async () => {
		let closeControl!: HTMLButtonElement;
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign",
			resourceUrls: new Map(),
			dispose: vi.fn(),
		} as never);
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockImplementation(
			async function (this: OpenDesignTouchpointElement) {
				closeControl = document.createElement("button");
				closeControl.dataset.touchpointClose = "true";
				closeControl.disabled = true;
				this.shadowRoot?.replaceChildren(closeControl);
			},
		);
		const onCloseControlChange = vi.fn();
		const decision = runtime() as TestDecision;
		authorizeMount(decision);
		render(
			<TestTouchpointMount
				decision={decision}
				placementKey="opend.home.campaign-modal"
				testId="test-touchpoint-mount"
				onVisible={vi.fn()}
				isAuthorized={() => true}
				onCloseControlChange={onCloseControlChange}
			/>,
		);
		await waitFor(() =>
			expect(onCloseControlChange).toHaveBeenCalledWith(false),
		);
		closeControl.disabled = false;
		await waitFor(() =>
			expect(onCloseControlChange).toHaveBeenCalledWith(true),
		);
	});

	it("does not let a rejected stale Test mount overwrite a replacement close control", async () => {
		let rejectOldMount!: (reason?: unknown) => void;
		let mountCount = 0;
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign",
			resourceUrls: new Map(),
			dispose: vi.fn(),
		} as never);
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockImplementation(
			async function (this: OpenDesignTouchpointElement) {
				mountCount += 1;
				if (mountCount === 1) {
					await new Promise<never>((_, reject) => {
						rejectOldMount = reject;
					});
					return;
				}
				const close = document.createElement("button");
				close.dataset.touchpointClose = "true";
				this.shadowRoot?.replaceChildren(close);
			},
		);
		const onCloseControlChange = vi.fn();
		touchpointComponent.ensureWebTouchpointElement();
		const firstDecision = runtime() as TestDecision;
		const replacementDecision = {
			...firstDecision,
			content: { ...firstDecision.content, id: "replacement-version" },
		} as TestDecision;
		authorizeMount(firstDecision);
		const { rerender } = render(
			<div role="dialog">
				<TestTouchpointMount
					decision={firstDecision}
					placementKey="opend.home.campaign-modal"
					testId="test-touchpoint-mount"
					onVisible={vi.fn()}
					isAuthorized={() => true}
					onCloseControlChange={onCloseControlChange}
				/>
			</div>,
		);
		await waitFor(() => expect(mountCount).toBe(1));
		authorizeMount(replacementDecision);
		rerender(
			<div role="dialog">
				<TestTouchpointMount
					decision={replacementDecision}
					placementKey="opend.home.campaign-modal"
					testId="test-touchpoint-mount"
					onVisible={vi.fn()}
					isAuthorized={() => true}
					onCloseControlChange={onCloseControlChange}
				/>
			</div>,
		);
		await waitFor(() => expect(mountCount).toBe(2));
		await waitFor(() =>
			expect(onCloseControlChange).toHaveBeenLastCalledWith(true),
		);
		rejectOldMount(new Error("stale Test mount failed"));
		await Promise.resolve();
		expect(onCloseControlChange).toHaveBeenLastCalledWith(true);
	});

	it("skips a decision whose required capabilities drift from its immutable manifest and emits a diagnostic", async () => {
		const diagnostics: string[] = [];
		document.addEventListener(
			"touchpointdiagnostic",
			(event) => diagnostics.push((event as CustomEvent).detail.code),
			{ once: true },
		);
		vi.stubGlobal(
			"fetch",
			fetches({ ...runtime(), requiredCapabilities: ["unknown"] }),
		);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await waitFor(() =>
			expect(diagnostics).toEqual(["touchpoint_capability_unsupported"]),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});
	it("contains Tab focus with the host helper", async () => {
		const { trapWebTouchpointModalFocus } = await import(
			"../../src/components/touchpoint-component"
		);
		const modal = document.createElement("div");
		const first = document.createElement("button");
		const last = document.createElement("button");
		modal.append(first, last);
		document.body.append(modal);
		last.focus();
		const tab = new KeyboardEvent("keydown", {
			key: "Tab",
			bubbles: true,
			cancelable: true,
		});
		trapWebTouchpointModalFocus(tab, modal);
		expect(tab.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(first);
		modal.remove();
	});
});

describe("Test campaign decision and lifecycle guards", () => {
	it("rejects a response from another selected deployment or content placement before mounting", async () => {
		const diagnostics: string[] = [];
		document.addEventListener(
			"touchpointdiagnostic",
			(event) => diagnostics.push((event as CustomEvent).detail.code),
			{ once: true },
		);
		vi.stubGlobal(
			"fetch",
			fetches({ ...runtime(), deploymentId: "deployment-other" }),
		);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await waitFor(() =>
			expect(diagnostics).toEqual(["touchpoint_decision_mismatch"]),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});
	it("refuses a selected deployment whose immutable snapshot identity is missing", async () => {
		const base = fetches();
		vi.stubGlobal("fetch", async (url: string) => {
			const response = await base(url);
			if (!url.endsWith("/deployments")) return response;
			const body = await response.json();
			delete body.deployments[0].snapshotHash;
			return new Response(JSON.stringify(body));
		});
		const diagnostics: string[] = [];
		document.addEventListener(
			"touchpointdiagnostic",
			(event) => diagnostics.push((event as CustomEvent).detail.code),
			{ once: true },
		);
		render(
			<>
				<TestCampaignHarness authenticated />
				<TestRuntimeProbe />
			</>,
		);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await waitFor(() =>
			expect(diagnostics).toContain("touchpoint_decision_mismatch"),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.getByTestId("test-runtime-decision-count")).toHaveAttribute(
			"data-selected",
			"deployment-1",
		);
	});
	it.each(["activity", "tester", "actions"])(
		"rejects mismatched %s identity before mounting",
		async (kind) => {
			const value = runtime();
			const response = {
				...value,
				...(kind === "activity" ? { activityId: "other-activity" } : {}),
				...(kind === "tester"
					? {
							testContext: {
								...value.testContext,
								testerMemberId: "other-tester",
							},
						}
					: {}),
				...(kind === "actions"
					? {
							staticActions: [
								{
									id: "forged",
									target: { kind: "https", url: "https://example.com" },
								},
							],
						}
					: {}),
			};
			vi.stubGlobal("fetch", fetches(response));
			render(<TestCampaignHarness authenticated />);
			await screen.findByTestId("touchpoint-test-selector");
			fireEvent.change(screen.getByLabelText("Test activity"), {
				target: { value: "deployment-1" },
			});
			await waitFor(() =>
				expect(screen.getByTestId("touchpoint-test-clock")).toHaveTextContent("error"),
			);
			expect(screen.queryByRole("dialog")).toBeNull();
		},
	);
	it("clears selected Test content when the authenticated account changes", async () => {
		vi.stubGlobal("fetch", fetches());
		const { rerender } = render(
			<TestCampaignHarness authenticated sessionSubject="account-a" />,
		);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await screen.findByRole("dialog");
		rerender(<TestCampaignHarness authenticated sessionSubject="account-b" />);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(screen.getByLabelText("Test activity")).toHaveValue("");
	});
	it("does not let a late failed context request clear a newer selection", async () => {
		let failFirst!: (value: Response) => void;
		const firstContext = new Promise<Response>((resolve) => {
			failFirst = resolve;
		});
		const base = fetches();
		vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
			if (url.endsWith("/deployments")) {
				const body = await (await base(url)).json();
				body.deployments.push({
					...body.deployments[0],
					id: "deployment-2",
					activityId: "activity-2",
				});
				return new Response(JSON.stringify(body));
			}
			if (url.endsWith("/context")) {
				const selected = JSON.parse(String(init?.body)).deploymentId;
				if (selected === "deployment-1") return firstContext;
				return new Response(
					JSON.stringify({ ...runtime().testContext, deploymentId: selected }),
				);
			}
			const value = runtime();
			return new Response(
				JSON.stringify({
					...value,
					activityId: "activity-2",
					deploymentId: "deployment-2",
					testContext: { ...value.testContext, deploymentId: "deployment-2" },
				}),
			);
		});
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-2" },
		});
		await screen.findByRole("dialog");
		await act(async () => {
			failFirst(
				new Response(JSON.stringify({ error: "failed" }), { status: 500 }),
			);
			await firstContext;
		});
		await waitFor(() =>
			expect(screen.getByLabelText("Test activity")).toHaveValue(
				"deployment-2",
			),
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});
	it("gives initial focus to the first control a user can reach, past hidden and unfocusable ones", async () => {
		const { focusWebTouchpointModal } = await import(
			"../../src/components/touchpoint-component"
		);
		const modal = document.createElement("div");
		modal.tabIndex = -1;
		const component = document.createElement("opend-touchpoint");
		const shadow =
			component.shadowRoot ?? component.attachShadow({ mode: "open" });
		const hiddenInput = document.createElement("input");
		hiddenInput.type = "hidden";
		const collapsed = document.createElement("div");
		collapsed.style.display = "none";
		collapsed.append(document.createElement("button"));
		const invisible = document.createElement("button");
		invisible.style.visibility = "hidden";
		const inertGroup = document.createElement("div");
		inertGroup.inert = true;
		inertGroup.append(document.createElement("button"));
		const refusing = document.createElement("button");
		refusing.focus = () => {};
		const action = document.createElement("button");
		shadow.append(hiddenInput, collapsed, invisible, inertGroup, refusing, action);
		modal.append(component);
		document.body.append(modal);
		focusWebTouchpointModal(modal);
		expect(shadow.activeElement).toBe(action);
		action.remove();
		focusWebTouchpointModal(modal);
		expect(document.activeElement).toBe(modal);
		modal.remove();
	});
	it("traps both directions across the mounted open ShadowRoot boundary", async () => {
		const { trapWebTouchpointModalFocus } = await import(
			"../../src/components/touchpoint-component"
		);
		const modal = document.createElement("div");
		const close = document.createElement("button");
		const component = document.createElement("opend-touchpoint");
		const shadow =
			component.shadowRoot ?? component.attachShadow({ mode: "open" });
		const action = document.createElement("button");
		shadow.append(action);
		modal.append(close, component);
		document.body.append(modal);
		close.focus();
		const forward = new KeyboardEvent("keydown", {
			key: "Tab",
			bubbles: true,
			cancelable: true,
		});
		trapWebTouchpointModalFocus(forward, modal);
		expect(forward.defaultPrevented).toBe(true);
		expect(shadow.activeElement).toBe(action);
		action.focus();
		const wrapForward = new KeyboardEvent("keydown", {
			key: "Tab",
			bubbles: true,
			cancelable: true,
		});
		trapWebTouchpointModalFocus(wrapForward, modal);
		expect(wrapForward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(close);
		close.focus();
		const wrapReverse = new KeyboardEvent("keydown", {
			key: "Tab",
			shiftKey: true,
			bubbles: true,
			cancelable: true,
		});
		trapWebTouchpointModalFocus(wrapReverse, modal);
		expect(wrapReverse.defaultPrevented).toBe(true);
		expect(shadow.activeElement).toBe(action);
		modal.remove();
	});
	it("wraps Tab past controls that refuse focus in either direction", async () => {
		const { trapWebTouchpointModalFocus } = await import("../../src/components/touchpoint-component");
		const modal = document.createElement("div");
		modal.tabIndex = -1;
		const refusingFirst = document.createElement("button");
		const first = document.createElement("button");
		const last = document.createElement("button");
		const refusingLast = document.createElement("button");
		refusingFirst.focus = refusingLast.focus = () => {};
		modal.append(refusingFirst, first, last, refusingLast);
		document.body.append(modal);
		last.focus();
		const forward = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
		trapWebTouchpointModalFocus(forward, modal);
		expect(forward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(first);
		const reverse = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true });
		trapWebTouchpointModalFocus(reverse, modal);
		expect(reverse.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(last);
		first.remove();
		last.remove();
		trapWebTouchpointModalFocus(reverse, modal);
		expect(document.activeElement).toBe(modal);
		modal.remove();
	});
	it("never consumes a Test static target without an approved server event contract", async () => {
		const { dispatchTestCampaignAction } = await import(
			"../../src/components/TestCampaignModal"
		);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		Object.defineProperty(navigator, "userActivation", {
			configurable: true,
			value: { isActive: true },
		});
		await expect(
			dispatchTestCampaignAction(runtime() as any, "learn"),
		).resolves.toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});


	it.each([
		["missing authorization", undefined],
		["authorization longer than the 60-second Test lease", "2030-01-01T00:01:00.001Z"],
	])("does not mount with %s", async (_case, authorizationExpiresAt) => {
		const response = runtime();
		if (authorizationExpiresAt === undefined) delete (response as { authorizationExpiresAt?: string }).authorizationExpiresAt;
		else response.authorizationExpiresAt = authorizationExpiresAt;
		const fetchMock = fetches(response);
		vi.stubGlobal("fetch", fetchMock);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.includes("/test-runtime?"))).toBe(true));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

describe("Test runtime response adapter", () => {
	it("keeps a server-before response unmounted", async () => {
		const now = Date.now();
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("deployments")) return fetches()(url);
			if (init?.method === "POST") return new Response(JSON.stringify(runtime().testContext));
			return new Response(JSON.stringify({
				...runtime(),
				serverTime: new Date(now).toISOString(),
				startsAt: new Date(now + 10_000).toISOString(),
				endsAt: new Date(now + 20_000).toISOString(),
				authorizationExpiresAt: new Date(now + 20_000).toISOString(),
				testContext: { ...runtime().testContext, scheduleState: "before" },
			}));
		});
		vi.stubGlobal("fetch", fetchMock);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await waitFor(() => expect(screen.getByTestId("touchpoint-test-clock")).toHaveTextContent("before"));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("clears only when the server marks the selected activity ended", async () => {
		let ended = false;
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("deployments")) return fetches()(url);
			if (init?.method === "POST") return new Response(JSON.stringify(runtime().testContext));
			const base = Date.parse("2030-01-01T00:00:00.000Z");
			const serverTime = new Date(base + (ended ? 21_000 : 1_000)).toISOString();
			return new Response(JSON.stringify({
				...runtime(), serverTime, startsAt: new Date(base).toISOString(), endsAt: new Date(base + 20_000).toISOString(), authorizationExpiresAt: new Date(base + 20_000).toISOString(),
				testContext: { ...runtime().testContext, scheduleState: ended ? "ended" : "active" },
			}));
		});
		vi.stubGlobal("fetch", fetchMock);
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await screen.findByRole("dialog");
		ended = true;
		window.dispatchEvent(new Event("focus"));
		await waitFor(() => expect(screen.getByTestId("touchpoint-test-clock")).toHaveTextContent("ended"));
		expect(screen.queryByRole("dialog")).toBeNull();
	});
});


describe("Test campaign four-placement contract", () => {
	it("loads the real context shape, mounts every enabled placement, and records one server acceptance per visible host", async () => {
		const context = {
			deploymentId: "deployment-four",
			scenario: "realtime" as const,
			updatedAt: "2030-01-01T00:00:00.000Z",
		};
		const deployment = {
			id: "deployment-four",
			activityId: "activity-four",
			snapshotHash: "sha256:four-snapshot",
			snapshot: {
				contentVersionId: "version-four-placement",
				manifestHash: digest(JSON.stringify(allTestManifest)),
				artifactHash: "sha256:four-artifact",
				placementKeys: [...allTestPlacements],
			},
		};
		const responses = new Map(
			allTestPlacements.map((placementKey, index) => [
				placementKey,
				{
					...runtime(fourPlacementContent(placementKey)),
					deploymentId: deployment.id,
					serverTime: new Date(Date.parse("2030-01-01T00:00:00.000Z") + index).toISOString(),
					placementKey,
					snapshotHash: deployment.snapshotHash,
					artifactHash: deployment.snapshot.artifactHash,
					manifestHash: deployment.snapshot.manifestHash,
					requiredCapabilities:
						placementKey === "opend.home.campaign-modal"
							? ["close", "static-action"]
							: placementKey === "opend.home.account-badge"
								? ["static-action"]
								: ["hover", "static-action"],
					activityId: deployment.activityId,
					testContext: { ...context, scheduleState: "active" as const },
				},
			]),
		);
		(
			(globalThis as CampaignHostGlobal).__openDesignCampaignTestHost as {
				client: { osLocale: string };
			}
		).client.osLocale = "zh-CN";
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method === "POST" && url.includes("acceptances"))
				return new Response(JSON.stringify({ id: "acceptance" }), {
					status: 201,
				});
			if (url.includes("/production-runtime"))
				return new Response(null, { status: 404 });
			if (init?.method === "POST")
				return new Response(JSON.stringify(context), { status: 201 });
			if (url.includes("/deployments"))
				return new Response(JSON.stringify({ deployments: [deployment] }), {
					status: 200,
				});
			const placementKey = new URL(url, "http://127.0.0.1").searchParams.get(
				"placementKey",
			);
			return new Response(
				JSON.stringify(
					responses.get(placementKey as (typeof allTestPlacements)[number]),
				),
				{ status: 200 },
			);
		});
		vi.stubGlobal("fetch", fetchMock);
		const mount = vi
			.spyOn(OpenDesignTouchpointElement.prototype, "mount")
			.mockImplementation(async function (this: OpenDesignTouchpointElement) {
				this.shadowRoot?.replaceChildren(
					document.createTextNode("Verified campaign"),
				);
			});
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-four-placement",
			resourceUrls: new Map(),
			dispose: vi.fn(),
		} as never);
		vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({
			length: 1,
			item: () => null,
		} as unknown as DOMRectList);
		render(
			<>
				<TestRuntimeProbe />
				<TestCampaignHarness authenticated />
			</>,
		);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: deployment.id },
		});
		await screen.findByRole("dialog");
		await waitFor(() =>
			expect(
				screen.getByTestId("test-runtime-decision-count"),
			).toHaveTextContent("4"),
		);
		await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
		const acceptanceCalls = () =>
			fetchMock.mock.calls.filter(
				([url, init]) => init?.method === "POST" && url.includes("acceptances"),
			);
		await waitFor(() => expect(acceptanceCalls()).toHaveLength(1));
		expect(
			acceptanceCalls().map(
				([, init]) => JSON.parse(String(init?.body)).placementKey,
			),
		).toEqual(["opend.home.campaign-modal"]);
		for (const placementKey of allTestPlacements) {
			expect(
				fetchMock.mock.calls.some(
					([url, init]) =>
						init?.method !== "POST" &&
						new URL(url, "http://127.0.0.1").searchParams.get(
							"placementKey",
						) === placementKey,
				),
			).toBe(true);
		}
	});
});

describe("Test campaign realtime controller regressions", () => {
	it("selects once under StrictMode without duplicating the realtime context request", async () => {
		const fetchMock = fetches();
		vi.stubGlobal("fetch", fetchMock);
		render(<StrictMode><TestCampaignHarness authenticated /></StrictMode>);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), {
			target: { value: "deployment-1" },
		});
		await screen.findByRole("dialog");
		expect(fetchMock.mock.calls.filter(([url]) => url.includes("/context")).length).toBe(1);
	});

});

describe("Test runtime context generation", () => {
	const staleUpdatedAt = "2030-01-01T00:00:00.000Z";
	const freshUpdatedAt = "2030-01-01T00:00:05.000Z";
	const contextWith = (updatedAt: string) => ({ ...runtime().testContext, updatedAt });
	const decisionWith = (updatedAt: string) => ({
		...runtime(),
		testContext: { ...runtime().testContext, updatedAt, scheduleState: "active" as const },
	});
	const contextRequests = (fetchMock: ReturnType<typeof vi.fn>) =>
		fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/test-runtime/context")).length;
	function recordDiagnostics() {
		const codes: string[] = [];
		const listener = (event: Event) => codes.push((event as CustomEvent).detail.code);
		document.addEventListener("touchpointdiagnostic", listener);
		return { codes, stop: () => document.removeEventListener("touchpointdiagnostic", listener) };
	}
	/** The server's context and decisions each follow their own mutable generation. */
	function serverWith(state: { context: () => Response; decisionUpdatedAt: () => string }) {
		return vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("deployments")) return fetches()(url);
			if (init?.method === "POST") return state.context();
			return new Response(JSON.stringify(decisionWith(state.decisionUpdatedAt())));
		});
	}
	async function selectDeployment() {
		render(<TestCampaignHarness authenticated />);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
	}

	it("refetches a context the server replaced before the first decision and mounts", async () => {
		const contexts = [staleUpdatedAt, freshUpdatedAt];
		const fetchMock = serverWith({
			context: () => new Response(JSON.stringify(contextWith(contexts.shift() ?? freshUpdatedAt))),
			decisionUpdatedAt: () => freshUpdatedAt,
		});
		vi.stubGlobal("fetch", fetchMock);
		await selectDeployment();
		await screen.findByRole("dialog");
		expect(contextRequests(fetchMock)).toBe(2);
	});

	it("follows a context generation change while a campaign is displayed", async () => {
		let generation = staleUpdatedAt;
		const diagnostics = recordDiagnostics();
		const fetchMock = serverWith({
			context: () => new Response(JSON.stringify(contextWith(generation))),
			decisionUpdatedAt: () => generation,
		});
		vi.stubGlobal("fetch", fetchMock);
		await selectDeployment();
		await screen.findByRole("dialog");
		generation = freshUpdatedAt;
		window.dispatchEvent(new Event("focus"));
		await waitFor(() => expect(contextRequests(fetchMock)).toBe(2));
		await act(async () => {});
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		expect(diagnostics.codes).not.toContain("touchpoint_decision_mismatch");
		diagnostics.stop();
	});

	it("publishes the refreshed context and decisions instead of renewing the stale generation", async () => {
		let generation = staleUpdatedAt;
		let published: ReturnType<typeof useTestRuntime> = null;
		function Probe() {
			published = useTestRuntime();
			return null;
		}
		const fetchMock = serverWith({
			context: () => new Response(JSON.stringify(contextWith(generation))),
			decisionUpdatedAt: () => generation,
		});
		vi.stubGlobal("fetch", fetchMock);
		render(<Probe />);
		await selectDeployment();
		await screen.findByRole("dialog");
		await waitFor(() => expect(published?.context.updatedAt).toBe(staleUpdatedAt));
		generation = freshUpdatedAt;
		window.dispatchEvent(new Event("focus"));
		await waitFor(() => expect(published?.context.updatedAt).toBe(freshUpdatedAt));
		const decision = published!.decisions.get("opend.home.campaign-modal");
		expect(decision?.testContext.updatedAt).toBe(freshUpdatedAt);
		expect(published!.isAuthorized()).toBe(true);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("refetches at most once per attempt and stays closed while decisions keep disagreeing", async () => {
		const diagnostics = recordDiagnostics();
		const fetchMock = serverWith({
			context: () => new Response(JSON.stringify(contextWith(staleUpdatedAt))),
			decisionUpdatedAt: () => freshUpdatedAt,
		});
		vi.stubGlobal("fetch", fetchMock);
		await selectDeployment();
		await waitFor(() => expect(diagnostics.codes).toContain("touchpoint_decision_mismatch"));
		expect(contextRequests(fetchMock)).toBe(2);
		expect(screen.queryByRole("dialog")).toBeNull();
		diagnostics.stop();
	});

	it("fails closed when the server refuses the replacement context", async () => {
		const diagnostics = recordDiagnostics();
		const responses = [
			() => new Response(JSON.stringify(contextWith(staleUpdatedAt))),
			() => new Response(JSON.stringify({ error: "test_deployment_withdrawn" }), { status: 410 }),
		];
		const fetchMock = serverWith({
			context: () => (responses.shift() ?? responses[0]!)(),
			decisionUpdatedAt: () => freshUpdatedAt,
		});
		vi.stubGlobal("fetch", fetchMock);
		await selectDeployment();
		await waitFor(() => expect(diagnostics.codes).toContain("realtime_test_runtime_required"));
		expect(contextRequests(fetchMock)).toBe(2);
		expect(screen.queryByRole("dialog")).toBeNull();
		diagnostics.stop();
	});

	it("does not refetch the context for a mismatch the context cannot explain", async () => {
		const diagnostics = recordDiagnostics();
		const fetchMock = fetches({ ...runtime(), deploymentId: "deployment-other" });
		vi.stubGlobal("fetch", fetchMock);
		await selectDeployment();
		await waitFor(() => expect(diagnostics.codes).toContain("touchpoint_decision_mismatch"));
		expect(contextRequests(fetchMock)).toBe(1);
		expect(screen.queryByRole("dialog")).toBeNull();
		diagnostics.stop();
	});

	it("shares one context refetch across every placement that saw the old generation", async () => {
		const context = { deploymentId: "deployment-four", scenario: "realtime" as const };
		const deployment = {
			id: "deployment-four",
			activityId: "activity-four",
			snapshotHash: "sha256:four-snapshot",
			snapshot: {
				contentVersionId: "version-four-placement",
				manifestHash: digest(JSON.stringify(allTestManifest)),
				artifactHash: "sha256:four-artifact",
				placementKeys: [...allTestPlacements],
			},
		};
		((globalThis as CampaignHostGlobal).__openDesignCampaignTestHost as { client: { osLocale: string } }).client.osLocale = "zh-CN";
		const contexts = [staleUpdatedAt, freshUpdatedAt];
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("acceptances")) return new Response(JSON.stringify({ id: "acceptance" }), { status: 201 });
			if (url.includes("/production-runtime")) return new Response(null, { status: 404 });
			if (init?.method === "POST")
				return new Response(JSON.stringify({ ...context, updatedAt: contexts.shift() ?? freshUpdatedAt }), { status: 201 });
			if (url.includes("/deployments")) return new Response(JSON.stringify({ deployments: [deployment] }));
			const placementKey = new URL(url, "http://127.0.0.1").searchParams.get("placementKey") as (typeof allTestPlacements)[number];
			return new Response(JSON.stringify({
				...runtime(fourPlacementContent(placementKey)),
				deploymentId: deployment.id,
				placementKey,
				activityId: deployment.activityId,
				snapshotHash: deployment.snapshotHash,
				artifactHash: deployment.snapshot.artifactHash,
				manifestHash: deployment.snapshot.manifestHash,
				requiredCapabilities: placementKey === "opend.home.campaign-modal" ? ["close", "static-action"] : placementKey === "opend.home.account-badge" ? ["static-action"] : ["hover", "static-action"],
				testContext: { ...context, updatedAt: freshUpdatedAt, scheduleState: "active" as const },
			}));
		});
		vi.stubGlobal("fetch", fetchMock);
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({ entryUrl: "blob:test-four-placement", resourceUrls: new Map(), dispose: vi.fn() } as never);
		render(<><TestRuntimeProbe /><TestCampaignHarness authenticated /></>);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: deployment.id } });
		await waitFor(() => expect(screen.getByTestId("test-runtime-decision-count")).toHaveTextContent("4"));
		expect(contextRequests(fetchMock)).toBe(2);
	});

	it("withdraws at once when one placement answers 410 while a sibling hangs", async () => {
		const context = { deploymentId: "deployment-four", scenario: "realtime" as const, updatedAt: freshUpdatedAt };
		const deployment = {
			id: "deployment-four",
			activityId: "activity-four",
			snapshotHash: "sha256:four-snapshot",
			snapshot: {
				contentVersionId: "version-four-placement",
				manifestHash: digest(JSON.stringify(allTestManifest)),
				artifactHash: "sha256:four-artifact",
				placementKeys: [...allTestPlacements],
			},
		};
		((globalThis as CampaignHostGlobal).__openDesignCampaignTestHost as { client: { osLocale: string } }).client.osLocale = "zh-CN";
		let withdrawn = false;
		const hung: AbortSignal[] = [];
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("acceptances")) return new Response(JSON.stringify({ id: "acceptance" }), { status: 201 });
			if (url.includes("/production-runtime")) return new Response(null, { status: 404 });
			if (init?.method === "POST") return new Response(JSON.stringify(context), { status: 201 });
			if (url.includes("/deployments")) return new Response(JSON.stringify({ deployments: [deployment] }));
			const placementKey = new URL(url, "http://127.0.0.1").searchParams.get("placementKey") as (typeof allTestPlacements)[number];
			if (withdrawn && placementKey === "opend.home.campaign-modal")
				return new Response(JSON.stringify({ error: "test_deployment_withdrawn" }), { status: 410 });
			if (withdrawn)
				return new Promise<Response>((_resolve, reject) => {
					hung.push(init!.signal!);
					init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
				});
			return new Response(JSON.stringify({
				...runtime(fourPlacementContent(placementKey)),
				deploymentId: deployment.id,
				placementKey,
				activityId: deployment.activityId,
				snapshotHash: deployment.snapshotHash,
				artifactHash: deployment.snapshot.artifactHash,
				manifestHash: deployment.snapshot.manifestHash,
				requiredCapabilities: placementKey === "opend.home.campaign-modal" ? ["close", "static-action"] : placementKey === "opend.home.account-badge" ? ["static-action"] : ["hover", "static-action"],
				testContext: { ...context, scheduleState: "active" as const },
			}));
		});
		vi.stubGlobal("fetch", fetchMock);
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({ entryUrl: "blob:test-four-placement", resourceUrls: new Map(), dispose: vi.fn() } as never);
		render(<><TestRuntimeProbe /><TestCampaignHarness authenticated /></>);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: deployment.id } });
		await waitFor(() => expect(screen.getByTestId("test-runtime-decision-count")).toHaveTextContent("4"));
		withdrawn = true;
		window.dispatchEvent(new Event("focus"));
		// Well inside the lifecycle's 15-second request budget.
		await waitFor(() => expect(screen.getByTestId("test-runtime-decision-count")).toHaveTextContent("0"));
		expect(hung.length).toBeGreaterThan(0);
		expect(hung.every((signal) => signal.aborted)).toBe(true);
	});
});


describe("Test modal action dismissal", () => {
	it.each(["success", "failure", "stale", "unmounted", "hover"] as const)("handles %s", async (outcome) => {
		let dispatchAction!: (id: string) => Promise<void>;
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({
			entryUrl: "blob:test-campaign", resourceUrls: new Map(), dispose: vi.fn(),
		});
		vi.spyOn(OpenDesignTouchpointElement.prototype, "mount").mockImplementation(
			async (_entry, _digest, _context, _urls, _actions, options) => {
				dispatchAction = options!.dispatchAction!;
			},
		);
		Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: true } });
		let finish!: (accepted: boolean) => void;
		vi.spyOn(campaignNavigation, "navigateCampaignTarget").mockImplementationOnce(() =>
			new Promise<boolean>((resolve) => { finish = resolve; }),
		);
		const decision = { ...runtime(), staticActions: [{ id: "plan", target: { kind: "https", url: "https://example.com" } }] } as TestDecision;
		const placement = outcome === "hover" ? "opend.home.hover-entry" : "opend.home.campaign-modal";
		decision.placementKey = placement;
		decision.content = { ...decision.content, placementKey: placement, manifest: {
			...decision.content.manifest, placements: [{ ...manifest.placements[0]!, key: placement, staticActions: decision.staticActions }],
		} };
		authorizeMount(decision);
		const close = vi.fn();
		const view = render(<TestTouchpointMount decision={decision} placementKey={placement} testId="action-mount" onVisible={vi.fn()} isAuthorized={() => true} requestClose={close} />);
		await waitFor(() => expect(dispatchAction).toBeTypeOf("function"));
		const completion = dispatchAction("plan").catch((error: Error) => error.message);
		expect(close).not.toHaveBeenCalled();
		if (outcome === "stale") authorizeMount({ ...decision });
		if (outcome === "unmounted") view.unmount();
		let result: unknown;
		await act(async () => { finish(outcome !== "failure"); result = await completion; });
		expect(close).toHaveBeenCalledTimes(outcome === "success" ? 1 : 0);
		if (outcome === "failure") expect(result).toBe("touchpoint_action_denied");
	});
});


describe("negotiated immutable Test context", () => {
	const identity = (seed = "one") => ({
		contextId: `ctx-v1:${createHash("sha256").update("deployment-1/account-a/realtime").digest("hex")}`,
		generation: "7",
		contextToken: `ctx-token-v1:${createHash("sha256").update(seed).digest("hex")}`,
	});
	const context = (seed = "one") => ({ ...runtime().testContext, testerMemberId: "account-a", ...identity(seed) });
	const decision = (seed = "one"): TestDecision => ({ ...runtime() as TestDecision, testContext: context(seed) });
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
	const contextCalls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.filter(([url]) => String(url).endsWith("/context")).length;
	const runtimeCalls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.filter(([url]) => String(url).includes("test-runtime?"));
	let diagnostics: Array<{ code: string; detail?: string }>;
	let latest: ReturnType<typeof useTestRuntime>;
	const diagnostic = (event: Event) => diagnostics.push((event as CustomEvent).detail);
	function Probe() { latest = useTestRuntime(); return null; }
	beforeEach(() => {
		diagnostics = []; latest = null;
		document.addEventListener("touchpointdiagnostic", diagnostic);
	});
	afterEach(() => document.removeEventListener("touchpointdiagnostic", diagnostic));
	function server(options: { context?: () => Response | Promise<Response>; decision?: (url: string, init?: RequestInit) => Response | Promise<Response> } = {}) {
		const base = fetches();
		return vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("/deployments")) return base(url);
			if (url.endsWith("/context")) return options.context ? options.context() : json(context());
			if (url.includes("/acceptances")) return json({ id: "accepted" }, 201);
			if (url.includes("/production-runtime")) return new Response(null, { status: 404 });
			return options.decision ? options.decision(url, init) : json(decision());
		});
	}
	async function start(owner: string | null = "account-a") {
		const view = render(<><Probe /><TestCampaignHarness authenticated sessionSubject={owner} /></>);
		await screen.findByTestId("touchpoint-test-selector");
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		return view;
	}
	async function failed() {
		await waitFor(() => expect(screen.getByTestId("touchpoint-test-clock")).toHaveTextContent("error"));
		expect(screen.queryByRole("dialog")).toBeNull();
	}

	it("sends the acquired token on cold start and compares every immutable field", async () => {
		const mock = server(); vi.stubGlobal("fetch", mock);
		await start(); await screen.findByRole("dialog");
		expect(new URL(String(runtimeCalls(mock)[0]![0]), "http://localhost").searchParams.get("contextToken")).toBe(context().contextToken);
		for (const field of ["contextId", "generation", "contextToken"] as const) {
			const other = { ...decision(), testContext: { ...context(), [field]: field === "generation" ? "8" : identity("two").contextToken } };
			expect(isSelectedTestCampaignDecision(other, context())).toBe(false);
		}
		expect(isSelectedTestCampaignDecision({ ...decision(), testContext: { ...context(), updatedAt: "2030-01-01T00:00:05.000Z" } }, context())).toBe(true);
	});

	it("selects a fresh tester when the same account changes workspace on the same deployment", async () => {
		window.history.replaceState(null, "", "/");
		const directory = fetches();
		const mock = vi.fn(async (url: string, init?: RequestInit) => {
			const workspace = new Headers(init?.headers).get("x-vela-workspace-id");
			expect(["A", "B"]).toContain(workspace);
			const tester = { ...context(workspace!), testerMemberId: "member-" + workspace };
			if (url.endsWith("/deployments")) return directory(url);
			if (url.endsWith("/context")) return json(tester, 201);
			expect(new URL(url, "http://localhost").searchParams.get("contextToken")).toBe(tester.contextToken);
			return json({ ...decision(workspace!), testContext: tester });
		});
		vi.stubGlobal("fetch", mock);
		const host = (workspace: string) => <><Probe /><TestCampaignModal authenticated sessionSubject="account-a"
			workspaceId={workspace} workspaceMemberId={"member-" + workspace} /></>;
		const view = render(host("A"));
		await waitFor(() => expect(latest?.decisions.size).toBe(1));
		expect(latest?.context.testerMemberId).toBe("member-A");
		const previous = latest!;
		view.rerender(host("B"));
		expect(previous.isAuthorized()).toBe(false);
		await waitFor(() => expect(latest?.context.testerMemberId).toBe("member-B"));
		expect(latest?.decisions.size).toBe(1);
		expect(contextCalls(mock)).toBe(2);
	});

	it("repairs an equal-timestamp token mismatch once and records redacted correlated recovery", async () => {
		let posts = 0;
		const mock = server({ context: () => json(context(++posts === 1 ? "one" : "two")), decision: () => json(decision("two")) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(2);
		expect(latest?.context).toMatchObject(identity("two"));
		const drift = diagnostics.find(item => item.code === "touchpoint_test_context_drift");
		expect(drift).toBeDefined();
		const detail = JSON.parse(drift!.detail!);
		expect(detail).toMatchObject({ mode: "immutable", reason: "context_token_mismatch", retry: 1 });
		expect(detail.correlation).toEqual(expect.any(String));
		expect(detail.expected.context).toMatchObject({ contextId: context().contextId, generation: "7", tokenFingerprint: expect.any(String) });
		expect(drift!.detail).not.toContain(context().contextToken);
		expect(drift!.detail).not.toContain(context("two").contextToken);
	});

	it("ignores timestamp-only drift without refreshing or rebuilding a healthy host", async () => {
		let timestamp = context().updatedAt;
		const mock = server({ decision: () => json({ ...decision(), testContext: { ...context(), updatedAt: timestamp } }) });
		vi.stubGlobal("fetch", mock); await start(); const dialog = await screen.findByRole("dialog");
		const mounted = vi.mocked(OpenDesignTouchpointElement.prototype.mount).mock.calls.length;
		timestamp = "2030-01-01T00:00:05.000Z";
		act(() => window.dispatchEvent(new Event("focus")));
		await waitFor(() => expect(runtimeCalls(mock)).toHaveLength(2)); await act(async () => {});
		expect(contextCalls(mock)).toBe(1); expect(screen.getByRole("dialog")).toBe(dialog);
		expect(vi.mocked(OpenDesignTouchpointElement.prototype.mount)).toHaveBeenCalledTimes(mounted);
		expect(diagnostics.filter(item => item.code.includes("mismatch") || item.code.includes("drift"))).toEqual([]);
	});

	// OPEND-4143: the server-authenticated tester is a workspace member id, a
	// different identifier from the app account id passed as sessionSubject.
	it("accepts a valid context whose tester member id differs from the account id", async () => {
		const member = (seed = "one") => ({ ...context(seed), testerMemberId: "member-z0" });
		const mock = server({ context: () => json(member()), decision: () => json({ ...decision(), testContext: member() }) });
		vi.stubGlobal("fetch", mock); await start("account-a"); await screen.findByRole("dialog");
		expect(contextCalls(mock)).toBe(1); expect(latest?.context.testerMemberId).toBe("member-z0");
		expect(diagnostics.some(item => item.code === "touchpoint_decision_mismatch")).toBe(false);
	});

	it("recovers 409 drift for a tester member id that differs from the account id", async () => {
		let posts = 0;
		const member = (seed: string) => ({ ...context(seed), testerMemberId: "member-z0" });
		const mock = server({ context: () => json(member(++posts === 1 ? "one" : "two")), decision: url => {
			const token = new URL(url, "http://localhost").searchParams.get("contextToken");
			return token === context("two").contextToken
				? json({ ...decision("two"), testContext: member("two") })
				: json({ error: "test_context_mismatch", reason: "context_token_mismatch", testContext: member("two") }, 409);
		} });
		vi.stubGlobal("fetch", mock); await start("account-a"); await screen.findByRole("dialog");
		expect(contextCalls(mock)).toBe(2); expect(latest?.context).toMatchObject({ ...identity("two"), testerMemberId: "member-z0" });
		expect(diagnostics.some(item => item.code === "touchpoint_decision_mismatch")).toBe(false);
	});

	it("discards a late context acquired for the previous account", async () => {
		let posts = 0, finish!: (response: Response) => void;
		const late = new Promise<Response>(resolve => { finish = resolve; });
		const mock = server({ context: () => ++posts === 1 ? late : new Promise<Response>(() => {}) });
		vi.stubGlobal("fetch", mock);
		const view = await start("account-a");
		await waitFor(() => expect(contextCalls(mock)).toBe(1));
		view.rerender(<><Probe /><TestCampaignHarness authenticated sessionSubject="account-b" /></>);
		await act(async () => { finish(json({ ...context(), testerMemberId: "member-a" })); });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(runtimeCalls(mock)).toHaveLength(0);
		expect(latest?.decisions.size ?? 0).toBe(0);
	});

	it("rejects a re-acquired context that switches tester within one selection", async () => {
		let posts = 0;
		const member = (seed: string, tester: string) => ({ ...context(seed), testerMemberId: tester });
		// The follow-up decision agrees with the foreign context, so only the
		// selection's tester pin can reject it (a drift repair clears `context`).
		const mock = server({
			context: () => json(++posts === 1 ? member("one", "member-1") : member("two", "member-2")),
			decision: url => new URL(url, "http://localhost").searchParams.get("contextToken") === context("two").contextToken
				? json({ ...decision("two"), testContext: member("two", "member-2") })
				: json({ ...decision("two"), testContext: member("two", "member-1") }),
		});
		vi.stubGlobal("fetch", mock); await start(); await failed();
		expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(1);
		expect(diagnostics.some(item => item.code === "touchpoint_decision_mismatch")).toBe(true);
	});

	it.each(["contextId", "generation", "contextToken", "testerMemberId", "invalid-token"])("fails closed for acquired %s identity", async field => {
		const malformed: Record<string, unknown> = { ...context() };
		if (field === "invalid-token") malformed.contextToken = "credential-like-value";
		else delete malformed[field];
		const mock = server({ context: () => json(malformed) }); vi.stubGlobal("fetch", mock);
		await start(); await failed(); expect(runtimeCalls(mock)).toHaveLength(0);
		expect(diagnostics.some(item => item.code === "touchpoint_decision_mismatch")).toBe(true);
	});

	it.each(["downgrade", "partial", "wrong-tester", "wrong-snapshot", "wrong-placement", "wrong-actions", "wrong-deployment", "wrong-activity", "wrong-content", "wrong-manifest", "wrong-artifact", "wrong-capabilities", "invalid-time"])("never refreshes a %s decision even with context drift", async kind => {
		const value: Record<string, unknown> = { ...decision("two") };
		if (kind === "downgrade") value.testContext = { ...runtime().testContext, testerMemberId: "account-a" };
		if (kind === "partial") value.testContext = { ...context("two"), generation: undefined };
		if (kind === "wrong-tester") value.testContext = { ...context("two"), testerMemberId: "account-b" };
		if (kind === "wrong-snapshot") value.snapshotHash = "foreign";
		if (kind === "wrong-placement") value.placementKey = "opend.home.hover-entry";
		if (kind === "wrong-actions") value.staticActions = [{ id: "foreign", target: { kind: "https", url: "https://example.com" } }];
		if (kind === "wrong-deployment") value.deploymentId = "foreign";
		if (kind === "wrong-activity") value.activityId = "foreign";
		if (kind === "wrong-content") value.content = { ...content, id: "foreign" };
		if (kind === "wrong-manifest") value.manifestHash = "foreign";
		if (kind === "wrong-artifact") value.artifactHash = "foreign";
		if (kind === "wrong-capabilities") value.requiredCapabilities = ["unsupported"];
		if (kind === "invalid-time") value.serverTime = "malformed";
		const mock = server({ decision: () => json(value) }); vi.stubGlobal("fetch", mock);
		await start(); await failed(); expect(contextCalls(mock)).toBe(1);
	});

	it("bounds mismatch diagnostics to scalars and excludes malformed tokens, credentials and whole objects", async () => {
		const secret = "Bearer credential-value-must-never-be-logged";
		const mock = server({ decision: () => json({ ...decision(), snapshotHash: "x".repeat(10_000),
			testContext: { ...context(), contextId: secret, contextToken: secret, testerMemberId: { authorization: secret } },
			authorization: secret, controlKey: secret, resources: [{ bytes: secret }],
		}) });
		vi.stubGlobal("fetch", mock); await start(); await failed();
		const mismatch = diagnostics.find(item => item.code === "touchpoint_decision_mismatch")!;
		expect(mismatch.detail).not.toContain(secret); expect(mismatch.detail!.length).toBeLessThan(4_096);
		const detail = JSON.parse(mismatch.detail!);
		expect(detail.received.snapshotHash).toHaveLength(256);
		expect(detail.received.context).toMatchObject({ testerMemberId: null, contextId: null, tokenFingerprint: null });
		expect(contextCalls(mock)).toBe(1);
	});

	it("pins legacy mode and refuses an unsolicited immutable decision upgrade", async () => {
		const mock = server({ context: () => json(runtime().testContext) }); vi.stubGlobal("fetch", mock);
		await start(); await failed(); expect(contextCalls(mock)).toBe(1);
		expect(new URL(String(runtimeCalls(mock)[0]![0]), "http://localhost").searchParams.has("contextToken")).toBe(false);
	});

	it("reacquires typed 409 metadata without treating it as a display grant", async () => {
		let posts = 0, finish!: (response: Response) => void;
		const replacement = new Promise<Response>(resolve => { finish = resolve; });
		const mock = server({ context: () => ++posts === 1 ? json(context()) : replacement, decision: url => {
			const token = new URL(url, "http://localhost").searchParams.get("contextToken");
			return token === context("two").contextToken ? json(decision("two")) : json({ error: "test_context_mismatch", reason: "context_token_mismatch", testContext: context("two") }, 409);
		} });
		vi.stubGlobal("fetch", mock); await start();
		await waitFor(() => expect(contextCalls(mock)).toBe(2)); expect(latest?.decisions.size ?? 0).toBe(0);
		await act(async () => { finish(json(context("two"))); }); await screen.findByRole("dialog");
		expect(runtimeCalls(mock)).toHaveLength(2);
	});

	it.each(["foreign-tester", "foreign-deployment", "partial", "wrong-error", "unchanged"])("rejects %s 409 metadata without refreshing", async kind => {
		const value: Record<string, unknown> = { ...context("two") };
		if (kind === "foreign-tester") value.testerMemberId = "account-b";
		if (kind === "foreign-deployment") value.deploymentId = "other";
		if (kind === "partial") delete value.contextId;
		const mock = server({ decision: () => json({ error: kind === "wrong-error" ? "conflict" : "test_context_mismatch", reason: "context_token_mismatch", testContext: kind === "unchanged" ? context() : value }, 409) });
		vi.stubGlobal("fetch", mock); await start(); await failed(); expect(contextCalls(mock)).toBe(1);
	});

	it("bounds a repeatedly stale immutable server to one replacement round", async () => {
		const mock = server({ decision: () => json(decision("two")) }); vi.stubGlobal("fetch", mock);
		await start(); await failed(); expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(2);
		const terminal = diagnostics.find(item => item.code === "touchpoint_decision_mismatch");
		expect(JSON.parse(terminal!.detail!)).toMatchObject({ mode: "immutable", reason: "context_token_mismatch", retry: 1 });
	});

	it("follows live immutable identity drift without relying on updatedAt", async () => {
		let current = "one";
		const mock = server({ context: () => json(context(current)), decision: () => json(decision(current)) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		current = "two"; act(() => window.dispatchEvent(new Event("focus")));
		await waitFor(() => expect(latest?.context).toMatchObject(identity("two")));
		expect(contextCalls(mock)).toBe(2); expect(latest?.isAuthorized()).toBe(true);
	});

	it.each(["contextId", "generation"] as const)("compares %s independently of token and timestamp", async field => {
		const changed = { ...context(), [field]: field === "generation" ? "8" : `ctx-v1:${"b".repeat(64)}` };
		let posts = 0;
		const mock = server({ context: () => json(++posts === 1 ? context() : changed), decision: () => json({ ...decision(), testContext: changed }) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		expect(contextCalls(mock)).toBe(2); expect(latest?.context).toMatchObject(changed);
	});

	it("rejects changed schedule bounds with token drift without reacquiring context", async () => {
		let changed = false;
		const mock = server({ decision: () => json(changed ? { ...decision("two"), endsAt: "2030-01-01T02:00:00.000Z" } : decision()) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		changed = true; act(() => window.dispatchEvent(new Event("focus")));
		await failed(); expect(contextCalls(mock)).toBe(1);
	});

	it("never negotiates immutable identity without a current authenticated tester", async () => {
		const mock = server(); vi.stubGlobal("fetch", mock); await start(null); await failed();
		expect(runtimeCalls(mock)).toHaveLength(0);
	});

	it("rejects an immutable replacement POST downgrade after the one allowed refresh", async () => {
		let posts = 0;
		const mock = server({ context: () => json(++posts === 1 ? context() : runtime().testContext), decision: () => json(decision("two")) });
		vi.stubGlobal("fetch", mock); await start(); await failed();
		expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(1);
	});

	it("gives two independently acquired clients the same immutable identity despite clock metadata", async () => {
		let timestamp = context().updatedAt;
		const mock = server({ context: () => json({ ...context(), updatedAt: timestamp }) });
		vi.stubGlobal("fetch", mock); const first = await start(); await screen.findByRole("dialog");
		const firstIdentity = latest!.context; first.unmount(); clearTestRuntimeSession();
		timestamp = "2030-01-01T00:00:05.000Z";
		await start(); await screen.findByRole("dialog");
		expect(latest!.context).toMatchObject(identity()); expect(firstIdentity).toMatchObject(identity());
		expect(latest!.context.updatedAt).not.toBe(firstIdentity.updatedAt);
		expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(2);
	});

	it("keeps retained immutable decisions when remount context changes only updatedAt", async () => {
		let timestamp = context().updatedAt;
		const mock = server({ context: () => json({ ...context(), updatedAt: timestamp }) });
		vi.stubGlobal("fetch", mock); const first = await start(); await screen.findByRole("dialog");
		const held = latest!.decisions.get("opend.home.campaign-modal"); first.unmount();
		timestamp = "2030-01-01T00:00:05.000Z";
		render(<><Probe /><TestCampaignHarness authenticated /></>);
		await screen.findByRole("dialog"); await waitFor(() => expect(contextCalls(mock)).toBe(2)); await act(async () => {});
		expect(latest!.decisions.get("opend.home.campaign-modal")).toBe(held);
		expect(runtimeCalls(mock)).toHaveLength(2);
	});

	it.each([401, 403, 410])("treats HTTP %s as terminal withdrawal even when the body claims token drift", async status => {
		let refused = false;
		const mock = server({ decision: () => refused ? json({ error: "test_context_mismatch", reason: "context_token_mismatch", testContext: context("two") }, status) : json(decision()) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		refused = true; act(() => window.dispatchEvent(new Event("focus")));
		await failed(); expect(contextCalls(mock)).toBe(1); expect(latest?.decisions.size ?? 0).toBe(0);
	});

	it("fails closed on an unrepaired live token mismatch rather than retaining an old display grant", async () => {
		let drift = false;
		const mock = server({ decision: () => json(decision(drift ? "two" : "one")) });
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog");
		drift = true; act(() => window.dispatchEvent(new Event("focus")));
		await failed(); expect(latest?.decisions.size ?? 0).toBe(0); expect(contextCalls(mock)).toBe(2);
	});

	it.each(["network", "empty body", "null body", "unreadable JSON"])("preserves only the original short immutable grant after a %s renewal failure", async failure => {
		vi.useFakeTimers();
		let offline = false;
		const mock = server({ decision: async () => {
			if (!offline) return json(decision());
			if (failure === "empty body") return json({});
			if (failure === "null body") return json(null);
			if (failure === "unreadable JSON") return new Response("{", { status: 200 });
			throw new TypeError("Failed to fetch");
		} });
		vi.stubGlobal("fetch", mock); render(<><Probe /><TestCampaignHarness authenticated /></>);
		await act(async () => { await vi.advanceTimersByTimeAsync(0); });
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await act(async () => { await vi.advanceTimersByTimeAsync(0); }); expect(latest?.decisions.size).toBe(1);
		offline = true;
		await act(async () => { await vi.advanceTimersByTimeAsync(59_999); }); expect(latest?.decisions.size).toBe(1);
		await act(async () => { await vi.advanceTimersByTimeAsync(1); }); expect(latest?.decisions.size ?? 0).toBe(0);
		expect(contextCalls(mock)).toBe(1);
	});

	it.each(["context-fetch", "context-body", "decision-fetch", "decision-body", "409-body"])("fences late %s on activity switch even when abort is ignored", async stage => {
		let release!: (value: unknown) => void;
		const late = new Promise<unknown>(resolve => { release = resolve; });
		let oldStarted!: () => void;
		const started = new Promise<void>(resolve => { oldStarted = resolve; });
		const base = fetches();
		const oldSignals: AbortSignal[] = [];
		const mock = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
			if (url.includes("/deployments")) {
				const body = await (await base(url)).json();
				body.deployments.push({ ...body.deployments[0], id: "deployment-2", activityId: "activity-2" }); return json(body);
			}
			if (url.includes("/acceptances")) return json({ id: "accepted" }, 201);
			if (url.includes("/production-runtime")) return new Response(null, { status: 404 });
			const isContext = url.endsWith("/context");
			const deploymentId = isContext ? JSON.parse(String(init?.body)).deploymentId : new URL(url, "http://localhost").searchParams.get("deploymentId");
			const selectedContext = { ...context(deploymentId), deploymentId };
			const value = { ...decision(deploymentId), deploymentId, activityId: deploymentId === "deployment-1" ? "activity-1" : "activity-2", testContext: selectedContext };
			if (deploymentId === "deployment-1" && ((isContext && stage.startsWith("context")) || (!isContext && !stage.startsWith("context")))) {
				oldSignals.push(init!.signal!); oldStarted();
				return stage.endsWith("fetch") ? late as Promise<Response> : { ok: stage !== "409-body", status: stage === "409-body" ? 409 : 200, json: () => late } as Response;
			}
			return json(isContext ? selectedContext : value);
		});
		vi.stubGlobal("fetch", mock); await start(); await started;
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-2" } });
		await screen.findByRole("dialog"); expect(latest?.deployment.id).toBe("deployment-2");
		const acquired = latest!.context; const mounted = vi.mocked(OpenDesignTouchpointElement.prototype.mount).mock.calls.length;
		const oldValue = stage.startsWith("context") ? context("deployment-1") : stage === "409-body"
			? { error: "test_context_mismatch", reason: "context_token_mismatch", testContext: context("foreign") } : decision("deployment-1");
		await act(async () => { release(stage.endsWith("fetch") ? json(oldValue) : oldValue); await late; });
		expect(oldSignals.every(signal => signal.aborted)).toBe(true); expect(latest!.context).toBe(acquired);
		expect(latest?.deployment.id).toBe("deployment-2"); expect(vi.mocked(OpenDesignTouchpointElement.prototype.mount)).toHaveBeenCalledTimes(mounted);
		expect(diagnostics.filter(item => item.code.includes("mismatch") || item.code.includes("drift"))).toEqual([]);
	});

	it.each(["success", "failure"])("fences a parsed old-account context %s before requesting decisions", async outcome => {
		let release!: (value: unknown) => void;
		const late = new Promise<unknown>(resolve => { release = resolve; });
		let parsing!: () => void; const parsed = new Promise<void>(resolve => { parsing = resolve; });
		const mock = server({ context: () => { parsing(); return { ok: true, json: async () => { await late; if (outcome === "failure") throw new Error("old_account_parse_failure"); return context(); } } as Response; } });
		vi.stubGlobal("fetch", mock); const view = await start(); await parsed;
		view.rerender(<><Probe /><TestCampaignHarness authenticated sessionSubject="account-b" /></>);
		await act(async () => { release(context()); await late; });
		expect(latest?.decisions.size ?? 0).toBe(0); expect(runtimeCalls(mock)).toHaveLength(0); expect(screen.getByLabelText("Test activity")).toHaveValue("");
		expect(diagnostics.some(item => item.code === "old_account_parse_failure")).toBe(false);
	});

	/** All independent presentations share acquisition, but retain their own lease and host. */
	function multiServer(reply: (key: (typeof allTestPlacements)[number], token: string | null, init?: RequestInit) => Response | Promise<Response>, acquire: () => Response = () => json(context())) {
		const deployment = { id: "deployment-1", activityId: "activity-1", snapshotHash: "sha256:test-snapshot", snapshot: {
			contentVersionId: "version-four-placement", manifestHash: digest(JSON.stringify(allTestManifest)), artifactHash: "sha256:test-artifact", placementKeys: [...allTestPlacements],
		} };
		return vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes("/deployments")) return json({ deployments: [deployment] });
			if (url.endsWith("/context")) return acquire();
			if (url.includes("/acceptances")) return json({ id: "accepted" }, 201);
			if (url.includes("/production-runtime")) return new Response(null, { status: 404 });
			const query = new URL(url, "http://localhost").searchParams;
			return reply(query.get("placementKey") as (typeof allTestPlacements)[number], query.get("contextToken"), init);
		});
	}
	const multiDecision = (key: (typeof allTestPlacements)[number], seed = "one") => ({
		...decision(seed), placementKey: key, content: fourPlacementContent(key), manifestHash: digest(JSON.stringify(allTestManifest)),
		requiredCapabilities: key === "opend.home.campaign-modal" ? ["close", "static-action"] : key === "opend.home.account-badge" ? ["static-action"] : ["hover", "static-action"],
	});
	function multiSetup() {
		((globalThis as CampaignHostGlobal).__openDesignCampaignTestHost as { client: { osLocale: string } }).client.osLocale = "zh-CN";
		vi.spyOn(touchpointComponent, "verifyWebTouchpoint").mockResolvedValue({ entryUrl: "blob:immutable", resourceUrls: new Map(), dispose: vi.fn() });
	}

	it("single-flights one 409 refresh across presentations and ignores late old-round decision bodies", async () => {
		multiSetup();
		let posts = 0, release!: (value: unknown) => void;
		const late = new Promise<unknown>(resolve => { release = resolve; });
		const oldSignals: AbortSignal[] = [];
		const mock = multiServer((key, token, init) => {
			if (token === context("two").contextToken) return json(multiDecision(key, "two"));
			oldSignals.push(init!.signal!);
			if (key === "opend.home.campaign-modal") return json({ error: "test_context_mismatch", reason: "context_token_mismatch", testContext: context("two") }, 409);
			return { ok: true, status: 200, json: () => late } as Response;
		}, () => json(context(++posts === 1 ? "one" : "two")));
		vi.stubGlobal("fetch", mock); await start(); await waitFor(() => expect(latest?.decisions.size).toBe(4));
		expect(contextCalls(mock)).toBe(2); expect(runtimeCalls(mock)).toHaveLength(8);
		const held = latest!; const mounted = vi.mocked(OpenDesignTouchpointElement.prototype.mount).mock.calls.length;
		await act(async () => { release(multiDecision("opend.home.account-badge")); await late; });
		expect(oldSignals.every(signal => signal.aborted)).toBe(true); expect(latest?.context).toBe(held.context);
		expect(latest?.decisions.get("opend.home.account-badge")).toBe(held.decisions.get("opend.home.account-badge"));
		expect(vi.mocked(OpenDesignTouchpointElement.prototype.mount)).toHaveBeenCalledTimes(mounted);
		expect(diagnostics.filter(item => item.code === "touchpoint_test_context_drift")).toHaveLength(1);
	});

	it("isolates immutable presentation failures without hiding or remounting healthy hosts, and keeps hover atomic", async () => {
		multiSetup();
		let failing = false;
		const mock = multiServer(key => failing && (key === "opend.home.account-badge" || key === "opend.home.hover-entry")
			? Promise.reject(new TypeError("Failed to fetch")) : json(multiDecision(key)));
		vi.stubGlobal("fetch", mock); await start(); await screen.findByRole("dialog"); await waitFor(() => expect(latest?.decisions.size).toBe(4));
		const dialog = screen.getByRole("dialog"); const heldModal = latest!.decisions.get("opend.home.campaign-modal");
		const mounted = vi.mocked(OpenDesignTouchpointElement.prototype.mount).mock.calls.length;
		failing = true; act(() => window.dispatchEvent(new Event("focus")));
		await waitFor(() => expect(latest?.decisions.size).toBe(1));
		expect(latest!.decisions.has("opend.home.hover-layer")).toBe(false);
		expect(latest!.decisions.get("opend.home.campaign-modal")).toBe(heldModal); expect(screen.getByRole("dialog")).toBe(dialog);
		expect(vi.mocked(OpenDesignTouchpointElement.prototype.mount)).toHaveBeenCalledTimes(mounted); expect(contextCalls(mock)).toBe(1);
	});

	it("withdraws immutable siblings immediately and refuses a late abort-ignoring body after 410", async () => {
		multiSetup();
		let withdrawn = false, release!: (value: unknown) => void;
		const late = new Promise<unknown>(resolve => { release = resolve; }); const hung: AbortSignal[] = [];
		const mock = multiServer((key, _token, init) => {
			if (!withdrawn) return json(multiDecision(key));
			if (key === "opend.home.campaign-modal") return json({ error: "test_deployment_withdrawn" }, 410);
			hung.push(init!.signal!); return { ok: true, status: 200, json: () => late } as Response;
		});
		vi.stubGlobal("fetch", mock); await start(); await waitFor(() => expect(latest?.decisions.size).toBe(4));
		withdrawn = true; act(() => window.dispatchEvent(new Event("focus")));
		await waitFor(() => expect(latest?.decisions.size ?? 0).toBe(0)); expect(hung.length).toBeGreaterThan(0);
		await act(async () => { release(multiDecision("opend.home.account-badge")); await late; });
		expect(hung.every(signal => signal.aborted)).toBe(true); expect(latest?.decisions.size ?? 0).toBe(0); expect(contextCalls(mock)).toBe(1);
	});

	it.each(["fetch", "body"])("fences a late context %s after timeout while a fresh attempt owns the context", async stage => {
		vi.useFakeTimers();
		let resolveOld!: (value: Response | unknown) => void;
		const old = new Promise<Response | unknown>(resolve => { resolveOld = resolve; });
		let posts = 0;
		const mock = server({ context: () => ++posts === 1 ? (stage === "fetch" ? old as Promise<Response> : { ok: true, json: () => old } as Response) : json(context("two")), decision: () => json(decision("two")) });
		vi.stubGlobal("fetch", mock);
		const view = render(<><Probe /><TestCampaignHarness authenticated /></>);
		await act(async () => { await vi.advanceTimersByTimeAsync(0); });
		fireEvent.change(screen.getByLabelText("Test activity"), { target: { value: "deployment-1" } });
		await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
		act(() => window.dispatchEvent(new Event("focus")));
		await act(async () => { await vi.advanceTimersByTimeAsync(0); });
		expect(contextCalls(mock)).toBe(2); expect(latest?.context).toMatchObject(identity("two"));
		await act(async () => { resolveOld(stage === "fetch" ? json(context()) : context()); await old; });
		act(() => window.dispatchEvent(new Event("focus")));
		await act(async () => { await vi.advanceTimersByTimeAsync(0); });
		expect(latest?.context).toMatchObject(identity("two")); expect(contextCalls(mock)).toBe(2);
		expect(runtimeCalls(mock).every(([url]) => new URL(String(url), "http://localhost").searchParams.get("contextToken") === context("two").contextToken)).toBe(true);
		view.unmount();
	});
});
