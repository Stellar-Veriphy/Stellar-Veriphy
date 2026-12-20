/**
 * A timed-out verification must not look like a negative verification result.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";

import { VerificationStatusTracker } from "@/components/VerificationStatusTracker";

// The shared timestamp formatter is not needed to assert timeout presentation.
jest.mock("@/utils/formatDateTime", () => ({ formatDateTime: () => "a moment ago" }));

const NEGATIVE_WORDING = /rejected|did not pass|verification failed|polling error|^error$/i;
const NOT_A_FAILURE = /not a failed authenticity check/i;

const fetchMock = jest.fn();

function respondWith(body: Record<string, unknown>) {
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => body });
}

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
});

describe("VerificationStatusTracker timeout presentation", () => {
  it("presents a polling timeout as a missing result with a next step", async () => {
    respondWith({ status: "processing" });
    render(<VerificationStatusTracker jobId="job-1" autoStart />);

    await advance(300_000);

    const notice = screen.getByTestId("verification-timeout");
    expect(notice.textContent).toMatch(NOT_A_FAILURE);
    expect(notice.textContent).toMatch(/check the status again/i);
    expect(screen.getAllByText("Timed out: no result").length).toBeGreaterThan(0);
    expect(screen.queryAllByText(NEGATIVE_WORDING)).toHaveLength(0);
  });

  it("resumes checking when the user takes the next step", async () => {
    respondWith({ status: "processing" });
    render(<VerificationStatusTracker jobId="job-1" autoStart />);
    await advance(300_000);
    respondWith({ status: "certified" });

    fireEvent.click(screen.getByRole("button", { name: "Check status again" }));
    await advance(0);

    expect(screen.queryByTestId("verification-timeout")).toBeNull();
    expect(screen.getAllByText("Verification complete").length).toBeGreaterThan(0);
  });

  it("presents a provider timeout from the backend as a timeout, not an error", async () => {
    respondWith({
      status: "failed",
      failure: { version: 1, code: "PROVIDER_TIMEOUT", retryable: true },
    });
    render(<VerificationStatusTracker jobId="job-2" autoStart />);

    await advance(0);

    const notice = screen.getByTestId("verification-timeout");
    expect(notice.textContent).toMatch(NOT_A_FAILURE);
    expect(notice.textContent).toMatch(/submit the verification again/i);
    expect(screen.queryAllByText(NEGATIVE_WORDING)).toHaveLength(0);
  });

  it("keeps a real negative result distinct from a timeout", async () => {
    respondWith({
      status: "failed",
      failure: { version: 1, code: "VERIFICATION_REJECTED", retryable: false },
    });
    render(<VerificationStatusTracker jobId="job-3" autoStart />);

    await advance(0);

    expect(screen.queryByTestId("verification-timeout")).toBeNull();
    expect(screen.queryByText(NOT_A_FAILURE)).toBeNull();
    expect(screen.getAllByText("Error").length).toBeGreaterThan(0);
  });
});
