/** Thin React wrapper around ECharts with resize handling and a shared light theme. */
import * as echarts from "echarts";
import { useEffect, useRef } from "react";
import { GRID, SERIES, TEXT } from "../theme";

export type EChartsOption = echarts.EChartsOption;

const THEME = "em-light";
echarts.registerTheme(THEME, {
  color: SERIES,
  backgroundColor: "transparent",
  textStyle: { fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", color: TEXT.primary },
  title: { textStyle: { fontSize: 13, fontWeight: 600, color: TEXT.primary } },
  legend: { textStyle: { color: TEXT.secondary, fontSize: 11 }, itemWidth: 12, itemHeight: 8 },
  categoryAxis: {
    axisLine: { lineStyle: { color: "#bdbdbd" } },
    axisTick: { show: false },
    axisLabel: { color: TEXT.secondary, fontSize: 11 },
    splitLine: { lineStyle: { color: GRID } },
    nameTextStyle: { color: TEXT.secondary, fontSize: 11 },
  },
  valueAxis: {
    axisLine: { show: false },
    axisLabel: { color: TEXT.secondary, fontSize: 11 },
    splitLine: { lineStyle: { color: GRID } },
    nameTextStyle: { color: TEXT.secondary, fontSize: 11 },
  },
  tooltip: {
    backgroundColor: "rgba(255,255,255,0.97)",
    borderColor: "#e2e2e2",
    textStyle: { color: TEXT.primary, fontSize: 12 },
    extraCssText: "box-shadow: 0 4px 16px rgba(0,0,0,.08); border-radius: 8px;",
  },
  line: { symbolSize: 6, lineStyle: { width: 2 } },
});

interface Props {
  option: EChartsOption;
  height?: number | string;
  className?: string;
  onClick?: (params: echarts.ECElementEvent) => void;
  notMerge?: boolean;
}

export function EChart({ option, height = 300, className, onClick, notMerge = true }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    if (!ref.current) return;
    const c = echarts.init(ref.current, THEME, { renderer: "canvas" });
    chart.current = c;
    c.on("click", (p) => clickRef.current?.(p as echarts.ECElementEvent));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption({ animationDuration: 300, ...steadyMarkLines(option) }, { notMerge });
  }, [option, notMerge]);

  return <div ref={ref} className={className} style={{ height, width: "100%" }} />;
}

/**
 * Mark lines (playheads, thresholds, bounds) are rebuilt on every update; their
 * enter animation draws each line from one end and slides its label along it,
 * so vertical markers appeared to drop from the top. Draw them in place instead.
 */
function steadyMarkLines(option: EChartsOption): EChartsOption {
  const series = option.series;
  if (!Array.isArray(series)) return option;
  return {
    ...option,
    series: series.map((s) => (s && (s as { markLine?: object }).markLine ? { ...s, markLine: { animation: false, ...(s as { markLine: object }).markLine } } : s)),
  } as EChartsOption;
}
