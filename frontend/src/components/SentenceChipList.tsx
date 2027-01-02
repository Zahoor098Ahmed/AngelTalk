import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, Platform, ScrollView, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { selectFeedback, tapFeedback } from "../modules/haptics";
import { colors } from "../theme";

const HOLD_MS = 220; // touch: hold a card this long to pick it up (a quick swipe still scrolls)
const EDGE = 44; // dragging this close to either end scrolls the strip
const TOP = 7; // room for the remove button that sticks out of a card

interface Props<T extends { id: string }> {
  items: T[];
  /** Card width plus the gap after it. */
  slotWidth: number;
  cardWidth: number;
  cardHeight: number;
  renderItem: (item: T, index: number) => ReactNode;
  onMove: (from: number, to: number) => void;
  /** Share of the row on tablets, where the search box sits beside the sentence. */
  flex?: number;
}

interface Drag {
  id: string;
  from: number;
  to: number;
  startX: number;
  startY: number;
  pageX: number;
  startScroll: number;
  active: boolean;
}

/** New order of a sentence after the word at `from` is dropped at `to`. */
export function moveChip<T>(list: T[], from: number, to: number): T[] {
  if (from === to || !list[from]) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

const hasMouse = () => Platform.OS === "web" && typeof window !== "undefined" && !!window.matchMedia?.("(pointer: fine)").matches;

/** The words of the sentence in a row. Hold a word and drag it to put it anywhere in the sentence. */
export default function SentenceChipList<T extends { id: string }>({ items, slotWidth, cardWidth, cardHeight, renderItem, onMove, flex }: Props<T>) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const frameRef = useRef<ComponentRef<typeof View>>(null);
  const frame = useRef({ x: 0, width: 0 });
  const scrollX = useRef(0);
  const positions = useRef(new Map<string, Animated.Value>()).current;
  const drag = useRef<Drag | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const edgeTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const latest = useRef({ items, slotWidth, onMove });
  latest.current = { items, slotWidth, onMove };

  const positionOf = (id: string, index: number) => {
    let value = positions.get(id);
    if (!value) positions.set(id, (value = new Animated.Value(index * slotWidth)));
    return value;
  };

  const slide = (id: string, index: number, done?: () => void) =>
    Animated.timing(positionOf(id, index), { toValue: index * latest.current.slotWidth, duration: 140, useNativeDriver: false }).start(done && (() => done()));

  const stopTimers = useCallback(() => {
    clearTimeout(holdTimer.current);
    clearInterval(edgeTimer.current);
  }, []);
  useEffect(() => stopTimers, [stopTimers]);

  // the sentence changed (word added, removed or moved): every card takes its own place
  const order = items.map((item) => item.id).join("|");
  useLayoutEffect(() => {
    stopTimers();
    drag.current = null;
    setLiftedId(null);
    const ids = new Set(items.map((item) => item.id));
    for (const id of positions.keys()) if (!ids.has(id)) positions.delete(id);
    items.forEach((item, i) => {
      const value = positionOf(item.id, i);
      value.stopAnimation();
      value.setValue(i * slotWidth);
    });
  }, [order, slotWidth]);

  // a new word is added at the end: show it
  const shownCount = useRef(0);
  function onContentSizeChange() {
    if (items.length > shownCount.current) scrollRef.current?.scrollToEnd({ animated: false });
    shownCount.current = items.length;
  }

  // browsers on touch screens: keep the page still, and no long-press menu, while a word is dragged
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = frameRef.current as unknown as HTMLElement | null;
    const hold = (e: Event) => {
      if (drag.current?.active && e.cancelable) e.preventDefault();
    };
    const noMenu = (e: Event) => {
      if (drag.current) e.preventDefault();
    };
    node?.addEventListener("touchmove", hold, { passive: false });
    node?.addEventListener("contextmenu", noMenu);
    node?.addEventListener("dragstart", noMenu);
    return () => {
      node?.removeEventListener("touchmove", hold);
      node?.removeEventListener("contextmenu", noMenu);
      node?.removeEventListener("dragstart", noMenu);
    };
  }, []);

  function follow() {
    const d = drag.current;
    if (!d?.active) return;
    const { items: list, slotWidth: slot } = latest.current;
    const left = Math.max(0, Math.min((list.length - 1) * slot, d.from * slot + d.pageX - d.startX + scrollX.current - d.startScroll));
    positions.get(d.id)?.setValue(left);
    const to = Math.round(left / slot);
    if (to === d.to) return;
    d.to = to;
    selectFeedback();
    list.forEach((item, i) => {
      if (i === d.from) return;
      slide(item.id, i > d.from && i <= to ? i - 1 : i < d.from && i >= to ? i + 1 : i);
    });
  }

  function scrollAtEdges() {
    const d = drag.current;
    const { x, width } = frame.current;
    if (!d?.active || !width) return;
    const step = d.pageX < x + EDGE ? -9 : d.pageX > x + width - EDGE ? 9 : 0;
    const max = Math.max(0, latest.current.items.length * latest.current.slotWidth - width);
    const next = Math.max(0, Math.min(max, scrollX.current + step));
    if (!step || next === scrollX.current) return;
    scrollX.current = next;
    scrollRef.current?.scrollTo({ x: next, animated: false });
    follow();
  }

  function pickUp() {
    const d = drag.current;
    if (!d || d.active || latest.current.items.length < 2) return;
    d.active = true;
    d.startScroll = scrollX.current;
    frameRef.current?.measureInWindow((x, _y, width) => {
      frame.current = { x, width };
    });
    tapFeedback();
    setLiftedId(d.id);
    edgeTimer.current = setInterval(scrollAtEdges, 16);
  }

  function onGrant(e: GestureResponderEvent, id: string, index: number) {
    stopTimers();
    if (drag.current?.active) return;
    const { pageX, pageY } = e.nativeEvent;
    drag.current = { id, from: index, to: index, startX: pageX, startY: pageY, pageX, startScroll: scrollX.current, active: false };
    if (!hasMouse()) holdTimer.current = setTimeout(pickUp, HOLD_MS);
  }

  function onDragMove(e: GestureResponderEvent) {
    const d = drag.current;
    if (!d) return;
    const { pageX, pageY } = e.nativeEvent;
    d.pageX = pageX;
    if (!d.active && Math.hypot(pageX - d.startX, pageY - d.startY) > (hasMouse() ? 4 : 10)) {
      if (hasMouse()) pickUp();
      else {
        // moved before the hold was over: this is a swipe, not a drag
        stopTimers();
        drag.current = null;
      }
    }
    follow();
  }

  function onDrop(cancelled: boolean) {
    stopTimers();
    const d = drag.current;
    if (!d?.active) {
      drag.current = null;
      return;
    }
    const to = cancelled ? d.from : d.to;
    if (cancelled) latest.current.items.forEach((item, i) => i !== d.from && slide(item.id, i));
    slide(d.id, to, () => {
      if (drag.current !== d) return; // the sentence changed meanwhile
      drag.current = null;
      setLiftedId(null);
      if (to !== d.from) latest.current.onMove(d.from, to);
    });
  }

  return (
    <View ref={frameRef} collapsable={false} style={flex ? { flex } : undefined}>
      <ScrollView
        ref={scrollRef}
        horizontal
        scrollEnabled={!liftedId}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={(e) => {
          scrollX.current = e.nativeEvent.contentOffset.x;
        }}
        onContentSizeChange={onContentSizeChange}
        contentContainerStyle={{ paddingLeft: 4, paddingRight: 6 }}
      >
        <View style={{ width: items.length * slotWidth, height: cardHeight + TOP + 3 }}>
          {items.map((item, i) => {
            const lifted = item.id === liftedId;
            return (
              <Animated.View
                key={item.id}
                style={[styles.slot, { width: cardWidth, height: cardHeight, left: positionOf(item.id, i) }, lifted && styles.lifted]}
                onStartShouldSetResponder={() => true}
                onResponderTerminationRequest={() => !drag.current?.active}
                onResponderGrant={(e: GestureResponderEvent) => onGrant(e, item.id, i)}
                onResponderMove={onDragMove}
                onResponderRelease={() => onDrop(false)}
                onResponderTerminate={() => onDrop(true)}
              >
                {renderItem(item, i)}
                {items.length > 1 && (
                  <View style={styles.grip} pointerEvents="none">
                    <Ionicons name="swap-horizontal" size={11} color={colors.forest} />
                  </View>
                )}
              </Animated.View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { position: "absolute", top: TOP, userSelect: "none", ...(Platform.OS === "web" ? ({ cursor: "grab" } as object) : {}) },
  lifted: { zIndex: 20, elevation: 12, transform: [{ scale: 1.06 }], opacity: 0.95 },
  grip: {
    position: "absolute", top: 3, left: 3, width: 17, height: 17, borderRadius: 9,
    alignItems: "center", justifyContent: "center", backgroundColor: colors.forestLight,
  },
});
