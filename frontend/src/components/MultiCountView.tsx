import React from "react";
import { View } from "react-native";

interface Props {
  count: number;
  size: number;
  renderItem: (itemSize: number, index: number) => React.ReactNode;
}

/**
 * Renders 1..9 copies of an item neatly inside a square tile of `size`:
 * - 1: single full-size picture
 * - 2: two side-by-side pictures (plural default)
 * - 3–4: crisp 2×2 grid
 * - 5–9: crisp 3-column centered grid (e.g. 5 = 3 on top + 2 centered below)
 */
export default function MultiCountView({ count, size, renderItem }: Props) {
  const n = Math.max(1, Math.min(9, Math.round(count)));
  if (n === 1) {
    return <>{renderItem(size, 0)}</>;
  }

  const cols = n <= 2 ? 2 : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const gap = n <= 4 ? 2 : 1;
  const itemSize = Math.max(
    14,
    Math.floor(Math.min((size - gap * (cols - 1)) / cols, (size - gap * (rows - 1)) / rows)),
  );

  return (
    <View
      style={{
        width: size,
        height: size,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "center",
        alignContent: "center",
        gap,
      }}
    >
      {Array.from({ length: n }, (_, idx) => (
        <View
          key={idx}
          style={{
            width: itemSize,
            height: itemSize,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {renderItem(itemSize, idx)}
        </View>
      ))}
    </View>
  );
}
