import { describe, expect, it } from "vitest";
import { compileExploreAggregation, defaultExploreAggregation } from "@/lib/exploreAggregation";

describe("compileExploreAggregation", () => {
  it("avoids source-column aliases and sorts by the resolved metric", () => {
    const config = defaultExploreAggregation();
    config.filter = 'service="api" or service="worker"';
    config.groups = [{ field: "http.status", direction: "column" }];
    config.metrics = [{ func: "count", field: "" }, { func: "p95", field: "latency.ms" }];
    config.sort = "count";
    config.limit = 15;
    expect(compileExploreAggregation(config, "status>=500", ["count", "count_2", "latency.ms"])).toBe(
      '(status>=500) and (service="api" or service="worker") | count() as count_3, p95("latency.ms") as p95_latency_ms by "http.status" | sort "count_3" desc | limit 15',
    );
  });

  it("distinguishes a field called time from a time bucket and avoids cutting the series", () => {
    const config = defaultExploreAggregation();
    config.groups = [{ field: null, direction: "row" }, { field: "time", direction: "column" }];
    config.limit = 5;
    config.sort = "time_bucket";
    config.descending = false;
    expect(compileExploreAggregation(config, "", ["time_bucket"])).toBe(
      '| count() as count by time as time_bucket_2, "time" | sort "time_bucket_2" asc',
    );
  });
});
