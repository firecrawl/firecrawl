import { afterEach, describe, expect, it, vi } from "vitest";
import { redisRateLimitClient, setValue } from "./redis";

describe("setValue", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses SET NX when nx is true", async () => {
    const set = vi
      .spyOn(redisRateLimitClient, "set")
      .mockResolvedValue("OK" as never);
    const expire = vi.spyOn(redisRateLimitClient, "expire");

    await setValue("key", "value", undefined, true);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("key", "value", "NX");
    expect(expire).not.toHaveBeenCalled();
  });

  it("combines expiry and NX atomically when both are requested", async () => {
    const set = vi
      .spyOn(redisRateLimitClient, "set")
      .mockResolvedValue("OK" as never);
    const expire = vi.spyOn(redisRateLimitClient, "expire");

    await setValue("key", "value", 60, true);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("key", "value", "EX", 60, "NX");
    expect(expire).not.toHaveBeenCalled();
  });

  it("keeps the existing SET EX behavior when nx is false", async () => {
    const set = vi
      .spyOn(redisRateLimitClient, "set")
      .mockResolvedValue("OK" as never);

    await setValue("key", "value", 60);

    expect(set).toHaveBeenCalledWith("key", "value", "EX", 60);
  });

  it("does a plain SET when neither expiry nor NX is requested", async () => {
    const set = vi
      .spyOn(redisRateLimitClient, "set")
      .mockResolvedValue("OK" as never);

    await setValue("key", "value");

    expect(set).toHaveBeenCalledWith("key", "value");
  });
});
