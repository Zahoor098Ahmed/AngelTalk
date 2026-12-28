import React, { useState, useEffect, useRef } from "react";
import { View, Pressable, StyleSheet, ScrollView, Image, Modal, ActivityIndicator, useWindowDimensions, Platform, Linking } from "react-native";
import Text from "./AppText";
import TextInput from "./AppTextInput";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { colors, radius } from "../theme";
import {
  BUILT_IN_SYMBOLS,
  SYMBOL_CATEGORIES,
  searchBuiltInSymbols,
  type BuiltInSymbol,
} from "../modules/builtInImageLibrary";
import { compressImageForTile, saveLocalTileImage } from "../modules/imageSearch";
import { ensureUsedPicturesLoaded, rememberPicture } from "../modules/usedPictures";
import SmartImage from "./SmartImage";

interface Props {
  visible: boolean;
  title?: string;
  currentImageUri?: string;
  defaultSearchTerm?: string;
  onSelectImage: (uri: string) => void;
  onRemoveImage?: () => void;
  onClose: () => void;
}

type TabKey = "gallery" | "library" | "web";

interface WebResult {
  id: string;
  name: string;
  url: string;
  thumb?: string;
  source?: string;
}

const PHOTO_VARIANTS_BY_PAGE: { suffix: string; label: string }[][] = [
  [
    { suffix: "", label: "" },
    { suffix: " real photo", label: "photo" },
    { suffix: " hd", label: "HD" },
    { suffix: " close up", label: "close up" },
    { suffix: " white background", label: "white bg" },
    { suffix: " studio", label: "studio" },
    { suffix: " colorful", label: "colorful" },
    { suffix: " new", label: "latest" },
    { suffix: " best", label: "clear" },
    { suffix: " isolated", label: "isolated" },
    { suffix: " high resolution", label: "high res" },
    { suffix: " photography", label: "photography" },
    { suffix: " product", label: "product" },
    { suffix: " top view", label: "top view" },
    { suffix: " bright", label: "bright" },
    { suffix: " clean", label: "clean" },
    { suffix: " macro", label: "detailed" },
    { suffix: " simple", label: "simple" },
  ],
  [
    { suffix: " collection", label: "collection" },
    { suffix: " everyday", label: "everyday" },
    { suffix: " natural light", label: "natural" },
    { suffix: " front view", label: "front view" },
    { suffix: " side view", label: "side view" },
    { suffix: " cute", label: "cute" },
    { suffix: " big", label: "large" },
    { suffix: " small", label: "compact" },
    { suffix: " set", label: "set" },
    { suffix: " outdoor", label: "outdoor" },
    { suffix: " indoor", label: "indoor" },
    { suffix: " on table", label: "on table" },
    { suffix: " hand holding", label: "in hand" },
    { suffix: " black", label: "dark" },
    { suffix: " white", label: "light" },
    { suffix: " red", label: "red" },
    { suffix: " blue", label: "blue" },
    { suffix: " green", label: "green" },
  ],
  [
    { suffix: " yellow", label: "yellow" },
    { suffix: " pink", label: "pink" },
    { suffix: " orange", label: "orange" },
    { suffix: " classic", label: "classic" },
    { suffix: " realistic", label: "realistic" },
    { suffix: " wallpaper", label: "wide" },
    { suffix: " portrait", label: "portrait" },
    { suffix: " stock photo", label: "stock" },
    { suffix: " commercial", label: "commercial" },
    { suffix: " lifestyle", label: "lifestyle" },
    { suffix: " flat lay", label: "flat lay" },
    { suffix: " minimalist", label: "minimal" },
  ],
];

const CHROME_FILTER_CHIPS = [
  { id: "all", label: "All", suffix: "" },
  { id: "hd", label: "HD Photo", suffix: "photography" },
  { id: "closeup", label: "Close-up", suffix: "close up" },
  { id: "white", label: "White bg", suffix: "white background" },
  { id: "fresh", label: "Natural", suffix: "real" },
  { id: "kids", label: "Kids", suffix: "kids" },
];

export default function UniversalImagePickerModal({
  visible,
  title = "Select Picture",
  currentImageUri,
  defaultSearchTerm = "",
  onSelectImage,
  onRemoveImage,
  onClose,
}: Props) {
  const { width } = useWindowDimensions();
  const [activeTab, setActiveTab] = useState<TabKey>("library");
  const [usedTick, setUsedTick] = useState(0); // re-read the "Used" pictures once loaded
  useEffect(() => {
    if (visible) ensureUsedPicturesLoaded().then(() => setUsedTick((n) => n + 1));
  }, [visible]);
  /** Every picture picked here is remembered for the library's "⭐ Used" section. */
  const choosePicture = (uri: string, name?: string) => {
    rememberPicture(uri, name || defaultSearchTerm || title.replace(/^Picture for\s*/i, "").replace(/["“”]/g, ""));
    setUsedTick((n) => n + 1);
    onSelectImage(uri);
  };
  const [previewUri, setPreviewUri] = useState<string | undefined>(currentImageUri);

  // App Library Tab state
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] = useState<string>("all");

  // Chrome / Web Search Tab state
  const [webQuery, setWebQuery] = useState(defaultSearchTerm);
  const [webUrlInput, setWebUrlInput] = useState("");
  const [showPasteLink, setShowPasteLink] = useState(false);
  const [webFilter, setWebFilter] = useState("all");
  const [webSearching, setWebSearching] = useState(false);
  const [webLoadingMore, setWebLoadingMore] = useState(false);
  const [webPage, setWebPage] = useState(1);
  const [hasMoreWeb, setHasMoreWeb] = useState(true);
  const [webResults, setWebResults] = useState<WebResult[]>([]);
  const [failedWebUrls, setFailedWebUrls] = useState<Record<string, true>>({});
  const [webError, setWebError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setPreviewUri(currentImageUri);
      const cleanTerm = (defaultSearchTerm || "").trim();
      const isPlaceholder =
        !cleanTerm ||
        cleanTerm.toLowerCase().includes("word") ||
        cleanTerm.toLowerCase().includes("shelf") ||
        cleanTerm.toLowerCase().includes("category") ||
        cleanTerm.toLowerCase().startsWith("untitled");
      const initialTerm = isPlaceholder ? "" : cleanTerm;
      setWebQuery(initialTerm);
      setWebFilter("all");
      setShowPasteLink(false);
      setLibraryQuery(""); // Start library clean with all symbols visible
      if (initialTerm) {
        void performWebSearch(initialTerm, "all");
      }
    }
  }, [visible, currentImageUri, defaultSearchTerm]);

  // Option 1: Gallery / Device Upload
  async function pickFromGallery() {
    if (Platform.OS === "web") {
      try {
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.8,
        });
        if (!res.canceled && res.assets && res.assets[0]?.uri) {
          const uri = res.assets[0].uri;
          const compressed = await compressImageForTile(uri);
          setPreviewUri(compressed);
          choosePicture(compressed);
          onClose();
          return;
        }
      } catch (err) {
        console.warn("Image picker error on web, using file input fallback:", err);
      }
      if (typeof document !== "undefined") {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.onchange = (e: any) => {
          const file = e.target?.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            const result = reader.result as string;
            if (result) {
              const compressed = await compressImageForTile(result);
              setPreviewUri(compressed);
              choosePicture(compressed);
              onClose();
            }
          };
          reader.readAsDataURL(file);
        };
        input.click();
      }
      return;
    }

    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!res.canceled && res.assets && res.assets[0]?.uri) {
        // Copy out of the picker's cache into permanent app storage
        const saved = (await saveLocalTileImage(res.assets[0].uri, `pick_${Date.now()}`)) || res.assets[0].uri;
        setPreviewUri(saved);
        choosePicture(saved);
        onClose();
      }
    } catch (err) {
      console.warn("Image picker error:", err);
    }
  }

  async function takePhoto() {
    try {
      const res = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!res.canceled && res.assets && res.assets[0]?.uri) {
        const saved = (await saveLocalTileImage(res.assets[0].uri, `photo_${Date.now()}`)) || res.assets[0].uri;
        setPreviewUri(saved);
        choosePicture(saved);
        onClose();
      }
    } catch (err) {
      console.warn("Camera error:", err);
    }
  }

  // Option 2: App Library Selection
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  usedTick; // recompute when the "Used" list changes
  const filteredSymbols = searchBuiltInSymbols(libraryQuery, libraryCategory);

  function handleSelectSymbol(symbol: BuiltInSymbol) {
    setPreviewUri(symbol.url);
    choosePicture(symbol.url, symbol.name);
    onClose();
  }

  // Option 3: Chrome / Google Images style Real-Photo Search with pagination (Load More)
  // Returns accurate real photos matching the exact search term, hiding any broken thumbnails.
  const webSearchId = useRef(0);
  async function performWebSearch(searchTerm?: string, filterId?: string, page = 1) {
    const rawQ = (searchTerm ?? webQuery).trim();
    if (!rawQ) return;
    // Disambiguate everyday words that otherwise match US city names (e.g. Mobile, Alabama)
    const lowerRaw = rawQ.toLowerCase();
    const baseQ = lowerRaw === "mobile" ? "mobile phone" : rawQ;
    const activeF = filterId ?? webFilter;
    const chip = CHROME_FILTER_CHIPS.find((c) => c.id === activeF);
    const q = chip?.suffix ? `${baseQ} ${chip.suffix}` : baseQ;
    const id = page === 1 ? ++webSearchId.current : webSearchId.current;

    if (page === 1) {
      setWebSearching(true);
      setWebError(null);
      setFailedWebUrls({});
      setWebPage(1);
      setHasMoreWeb(true);
    } else {
      setWebLoadingMore(true);
    }

    const displayBase = rawQ.charAt(0).toUpperCase() + rawQ.slice(1);
    const pageVariants = PHOTO_VARIANTS_BY_PAGE[page - 1] ?? [];
    const instantResults: WebResult[] = pageVariants.map((v, idx) => {
      const fullQ = `${q}${v.suffix}`.trim();
      const shard = ((page * 3 + idx) % 4) + 1;
      const url = `https://tse${shard}.mm.bing.net/th?q=${encodeURIComponent(fullQ)}&w=480&h=400&c=7&rs=1&p=0`;
      return {
        id: `bing_${id}_p${page}_${idx}`,
        name: v.label ? `${displayBase} ${v.label}` : displayBase,
        url,
        thumb: url,
        source: "Web Images",
      };
    });

    if (page === 1) {
      setWebResults(instantResults);
    } else if (instantResults.length > 0) {
      setWebResults((prev) => {
        const seen = new Set(prev.map((r) => r.url));
        return [...prev, ...instantResults.filter((r) => !seen.has(r.url))];
      });
    }

    const getJson = async <T,>(url: string): Promise<T | null> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        return res.ok ? ((await res.json()) as T) : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };
    const isRealPhotoUrl = (u: string) =>
      !!u && !/\.svg(\?|$)/i.test(u) && !/\.pdf(\?|$)/i.test(u) && !/\.tif{1,2}(\?|$)/i.test(u);

    let openverseCount = 0;
    const add = (items: WebResult[]) => {
      if (id !== webSearchId.current || items.length === 0) return;
      const valid = items.filter((r) => isRealPhotoUrl(r.url));
      if (valid.length === 0) return;
      openverseCount += valid.length;
      setWebResults((prev) => {
        const seen = new Set(prev.map((r) => r.url));
        return [...prev, ...valid.filter((r) => !seen.has(r.url))];
      });
    };

    // Append paginated real photographs from Openverse (Flickr/Unsplash/StockSnap)
    const term = encodeURIComponent(q);
    await getJson<{
      results?: { id: string; title?: string; url: string; thumbnail?: string; source?: string; provider?: string }[];
    }>(`https://api.openverse.org/v1/images/?q=${term}&page=${page}&page_size=20&mature=false&category=photograph`).then((json) =>
      add(
        (json?.results ?? [])
          .filter((item) => item.thumbnail || item.url)
          .map((item) => ({
            id: `ov_${page}_${item.id}`,
            name: (item.title || displayBase).replace(/[_-]+/g, " ").trim(),
            url: item.thumbnail || item.url,
            thumb: item.thumbnail || item.url,
            source: (item.source || item.provider || "Web").replace(/^\w/, (c) => c.toUpperCase()),
          })),
      ),
    );

    if (id !== webSearchId.current) return;
    setWebPage(page);
    setHasMoreWeb(page < PHOTO_VARIANTS_BY_PAGE.length || openverseCount >= 10);
    setWebSearching(false);
    setWebLoadingMore(false);
  }

  function openInGoogleChrome() {
    const q = encodeURIComponent((webQuery || defaultSearchTerm || "food").trim());
    const url = `https://www.google.com/search?udm=2&q=${q}`;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      void Linking.openURL(url);
    }
  }

  function handleUseWebUrl() {
    const trimmed = webUrlInput.trim();
    if (!trimmed) return;
    setPreviewUri(trimmed);
    choosePicture(trimmed);
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { width: Math.min(width - 24, activeTab === "web" ? 780 : 540) }]}>
          {/* Top Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>{title}</Text>
              <Text style={styles.headerSubtitle}>
                Select an image from Gallery, App Library, or Chrome Search
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={20} color="#666666" />
            </Pressable>
          </View>

          {/* Current Selection Preview Bar */}
          {previewUri ? (
            <View style={styles.selectedBanner}>
              <SmartImage source={{ uri: previewUri }} style={styles.selectedThumb} />
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <Text style={styles.selectedBannerText} numberOfLines={1}>
                  Current picture selected
                </Text>
              </View>
              {onRemoveImage && (
                <Pressable
                  onPress={() => {
                    setPreviewUri(undefined);
                    onRemoveImage();
                  }}
                  style={styles.removeBtn}
                >
                  <Ionicons name="trash-outline" size={14} color="#c44545" />
                  <Text style={styles.removeBtnText}>Remove</Text>
                </Pressable>
              )}
            </View>
          ) : null}

          {/* 3 Option Selector Tabs */}
          <View style={styles.tabsRow}>
            <Pressable
              onPress={() => setActiveTab("gallery")}
              style={[styles.tabBtn, activeTab === "gallery" && styles.tabBtnActive]}
              accessibilityLabel="Tab-Gallery"
            >
              <Ionicons
                name="images-outline"
                size={16}
                color={activeTab === "gallery" ? colors.forest : "#666666"}
              />
              <Text style={[styles.tabBtnText, activeTab === "gallery" && styles.tabBtnTextActive]}>
                1. Gallery
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setActiveTab("library")}
              style={[styles.tabBtn, activeTab === "library" && styles.tabBtnActive]}
              accessibilityLabel="Tab-App-Library"
            >
              <Ionicons
                name="library-outline"
                size={16}
                color={activeTab === "library" ? colors.forest : "#666666"}
              />
              <Text style={[styles.tabBtnText, activeTab === "library" && styles.tabBtnTextActive]}>
                2. App Library
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setActiveTab("web")}
              style={[styles.tabBtn, activeTab === "web" && styles.tabBtnActive]}
              accessibilityLabel="Tab-Chrome-Search"
            >
              <Ionicons
                name="globe-outline"
                size={16}
                color={activeTab === "web" ? colors.forest : "#666666"}
              />
              <Text style={[styles.tabBtnText, activeTab === "web" && styles.tabBtnTextActive]}>
                3. Chrome Search
              </Text>
            </Pressable>
          </View>

          {/* Tab Content Container */}
          <View style={styles.tabContent}>
            {/* OPTION 1: GALLERY */}
            {activeTab === "gallery" && (
              <View style={styles.galleryContent}>
                <Pressable onPress={pickFromGallery} style={styles.uploadBigCard}>
                  <View style={styles.uploadIconWrap}>
                    <Ionicons name="folder-open" size={36} color={colors.forest} />
                  </View>
                  <Text style={styles.uploadCardTitle}>Choose from Device Gallery</Text>
                  <Text style={styles.uploadCardSub}>
                    Browse photos, camera roll, or image files on your phone/tablet/computer
                  </Text>
                  <View style={styles.chooseFilePill}>
                    <Ionicons name="cloud-upload" size={16} color="#ffffff" />
                    <Text style={styles.chooseFilePillText}>Select File / Photo</Text>
                  </View>
                </Pressable>

                <Pressable onPress={takePhoto} style={styles.cameraRowBtn}>
                  <Ionicons name="camera-outline" size={18} color={colors.forest} />
                  <Text style={styles.cameraRowBtnText}>Take picture with Camera</Text>
                </Pressable>
              </View>
            )}

            {/* OPTION 2: APP LIBRARY */}
            {activeTab === "library" && (
              <View style={{ flex: 1 }}>
                {/* Search in App Library */}
                <View style={styles.searchBarWrap}>
                  <Ionicons name="search" size={15} color="#888888" />
                  <TextInput
                    value={libraryQuery}
                    onChangeText={setLibraryQuery}
                    placeholder="Search 15,000 pictures (e.g. apple, car, happy)..."
                    placeholderTextColor="#999999"
                    style={styles.searchInput}
                  />
                  {libraryQuery.length > 0 && (
                    <Pressable onPress={() => setLibraryQuery("")} hitSlop={6}>
                      <Ionicons name="close-circle" size={16} color="#999999" />
                    </Pressable>
                  )}
                </View>

                {/* Categories Filter Horizontal Scroll */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.categoryPillsScroll}
                  contentContainerStyle={styles.categoryPillsRow}
                >
                  {SYMBOL_CATEGORIES.map((cat) => {
                    const active = libraryCategory === cat.id;
                    return (
                      <Pressable
                        key={cat.id}
                        onPress={() => setLibraryCategory(cat.id)}
                        style={[styles.categoryPill, active && styles.categoryPillActive]}
                      >
                        <Text style={{ fontSize: 13 }}>{cat.icon}</Text>
                        <Text
                          style={[
                            styles.categoryPillText,
                            active && styles.categoryPillTextActive,
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {/* Symbols Grid */}
                <ScrollView style={styles.symbolsScroll} contentContainerStyle={styles.symbolsGrid}>
                  {filteredSymbols.length === 0 ? (
                    <View style={styles.emptyWrap}>
                      <Text style={{ fontSize: 32 }}>🔍</Text>
                      <Text style={styles.emptyText}>No symbols matching "{libraryQuery}"</Text>
                    </View>
                  ) : (
                    filteredSymbols.map((item) => {
                      const isSelected = previewUri === item.url;
                      return (
                        <Pressable
                          key={item.id}
                          onPress={() => handleSelectSymbol(item)}
                          style={[styles.symbolCard, isSelected && styles.symbolCardSelected]}
                          accessibilityLabel={`symbol-${item.id}`}
                        >
                          <SmartImage source={{ uri: item.url }} style={styles.symbolImg} />
                          <Text style={styles.symbolName} numberOfLines={1}>
                            {item.name}
                          </Text>
                          {isSelected && (
                            <View style={styles.checkBadge}>
                              <Ionicons name="checkmark" size={11} color="#ffffff" />
                            </View>
                          )}
                        </Pressable>
                      );
                    })
                  )}
                </ScrollView>
              </View>
            )}

            {/* OPTION 3: CHROME / GOOGLE IMAGES STYLE REAL PHOTO SEARCH */}
            {activeTab === "web" && (
              <View style={styles.googleWrap}>
                {/* Google-style Top Bar with Wordmark + Pill Search Input */}
                <View style={styles.googleTopRow}>
                  <View style={styles.googleBrand}>
                    <Text style={styles.googleBrandText}>
                      <Text style={{ color: "#4285F4" }}>G</Text>
                      <Text style={{ color: "#EA4335" }}>o</Text>
                      <Text style={{ color: "#FBBC05" }}>o</Text>
                      <Text style={{ color: "#4285F4" }}>g</Text>
                      <Text style={{ color: "#34A853" }}>l</Text>
                      <Text style={{ color: "#EA4335" }}>e</Text>
                    </Text>
                  </View>

                  <View style={styles.googlePillSearch}>
                    <TextInput
                      value={webQuery}
                      onChangeText={setWebQuery}
                      placeholder="Search real photos..."
                      placeholderTextColor="#70757A"
                      style={styles.googleSearchInput}
                      onSubmitEditing={() => performWebSearch()}
                      returnKeyType="search"
                    />
                    {webQuery.length > 0 && (
                      <Pressable onPress={() => setWebQuery("")} hitSlop={6} style={{ paddingHorizontal: 4 }}>
                        <Ionicons name="close" size={18} color="#70757A" />
                      </Pressable>
                    )}
                    <View style={styles.googleSearchDivider} />
                    <Pressable
                      onPress={() => performWebSearch()}
                      disabled={webSearching || !webQuery.trim()}
                      style={[styles.googleSearchIconBtn, !webQuery.trim() && { opacity: 0.45 }]}
                      accessibilityLabel="Search real images"
                    >
                      <Ionicons name="search" size={18} color="#4285F4" />
                    </Pressable>
                  </View>
                </View>

                {/* Google Images Sub-nav Row */}
                <View style={styles.googleSubNav}>
                  <View style={styles.googleSubNavTabActive}>
                    <Text style={styles.googleSubNavTabTextActive}>Images</Text>
                  </View>
                  <View style={{ flex: 1 }} />
                  <Pressable onPress={() => setShowPasteLink((v) => !v)} style={styles.googleToolBtn}>
                    <Ionicons name="link-outline" size={14} color="#5F6368" />
                    <Text style={styles.googleToolBtnText}>Paste Link</Text>
                  </Pressable>
                  <Pressable onPress={openInGoogleChrome} style={styles.googleToolBtn}>
                    <Ionicons name="open-outline" size={14} color="#1A73E8" />
                    <Text style={[styles.googleToolBtnText, { color: "#1A73E8" }]}>Open Google</Text>
                  </Pressable>
                </View>

                {/* Optional Direct Image URL Bar */}
                {showPasteLink && (
                  <View style={styles.pasteUrlBar}>
                    <TextInput
                      value={webUrlInput}
                      onChangeText={setWebUrlInput}
                      placeholder="Paste image link from Chrome (https://...)"
                      placeholderTextColor="#999999"
                      style={[styles.searchInput, { fontSize: 12 }]}
                      autoCapitalize="none"
                      onSubmitEditing={handleUseWebUrl}
                    />
                    <Pressable
                      onPress={handleUseWebUrl}
                      disabled={!webUrlInput.trim()}
                      style={[styles.pasteUrlBtn, !webUrlInput.trim() && { opacity: 0.5 }]}
                    >
                      <Text style={styles.pasteUrlBtnText}>Use Link</Text>
                    </Pressable>
                  </View>
                )}

                {/* Google-style Filter Chips */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.googleChipsScroll}
                  contentContainerStyle={styles.googleChipsRow}
                >
                  {CHROME_FILTER_CHIPS.map((chip) => {
                    const active = webFilter === chip.id;
                    return (
                      <Pressable
                        key={chip.id}
                        onPress={() => {
                          setWebFilter(chip.id);
                          if (webQuery.trim()) void performWebSearch(webQuery, chip.id);
                        }}
                        style={[styles.googleChip, active && styles.googleChipActive]}
                      >
                        <Text style={[styles.googleChipText, active && styles.googleChipTextActive]}>
                          {chip.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {/* Google Images Real Photo Grid */}
                {webSearching && webResults.length === 0 ? (
                  <View style={styles.loadingWrap}>
                    <ActivityIndicator size="large" color="#4285F4" />
                    <Text style={styles.loadingText}>Loading real photos...</Text>
                  </View>
                ) : webError && webResults.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <Ionicons name="images-outline" size={34} color="#70757A" />
                    <Text style={styles.emptyText}>{webError}</Text>
                    <Pressable onPress={openInGoogleChrome} style={styles.openGoogleEmptyBtn}>
                      <Ionicons name="open-outline" size={15} color="#ffffff" />
                      <Text style={styles.openGoogleEmptyBtnText}>Search on Google.com</Text>
                    </Pressable>
                  </View>
                ) : (
                  <ScrollView style={styles.symbolsScroll} contentContainerStyle={styles.googlePhotoGrid}>
                    {webResults
                      .filter((item) => !failedWebUrls[item.url])
                      .map((item) => {
                        const isSelected = previewUri === item.url;
                        return (
                          <Pressable
                            key={item.id}
                            onPress={() => {
                              setPreviewUri(item.url);
                              choosePicture(item.url, item.name);
                              onClose();
                            }}
                            style={[
                              styles.googlePhotoCard,
                              { width: width >= 620 ? "31.5%" : "47.8%" },
                              isSelected && styles.googlePhotoCardSelected,
                            ]}
                          >
                            <View style={styles.googlePhotoFrame}>
                              <Image
                                source={{ uri: item.thumb || item.url }}
                                style={styles.googlePhotoImg}
                                resizeMode="cover"
                                onError={() =>
                                  setFailedWebUrls((prev) =>
                                    prev[item.url] ? prev : { ...prev, [item.url]: true },
                                  )
                                }
                              />
                              {isSelected && (
                                <View style={styles.checkBadge}>
                                  <Ionicons name="checkmark" size={11} color="#ffffff" />
                                </View>
                              )}
                            </View>
                            <Text style={styles.googlePhotoTitle} numberOfLines={1}>
                              {item.name}
                            </Text>
                            <View style={styles.googlePhotoSourceRow}>
                              <Ionicons name="globe-outline" size={11} color="#70757A" />
                              <Text style={styles.googlePhotoSource} numberOfLines={1}>
                                {item.source || "Web"}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    {hasMoreWeb && webResults.length > 0 && (
                      <View style={styles.loadMoreWrap}>
                        <Pressable
                          onPress={() => void performWebSearch(webQuery, webFilter, webPage + 1)}
                          disabled={webLoadingMore}
                          style={styles.loadMoreBtn}
                        >
                          {webLoadingMore ? (
                            <ActivityIndicator size="small" color="#1A73E8" />
                          ) : (
                            <Ionicons name="add-circle-outline" size={16} color="#1A73E8" />
                          )}
                          <Text style={styles.loadMoreBtnText}>
                            {webLoadingMore ? "Loading more photos..." : "Show more results"}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </ScrollView>
                )}
              </View>
            )}
          </View>

          {/* Modal Footer */}
          <View style={styles.footer}>
            <Pressable onPress={onClose} style={styles.closeFooterBtn}>
              <Text style={styles.closeFooterBtnText}>Done / Close</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: radius * 1.3,
    maxHeight: "88%",
    minHeight: 460,
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOpacity: 0.15,
    shadowRadius: 18,
    elevation: 8,
    display: "flex",
    flexDirection: "column",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#f0f0f0",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: "#1A3830",
  },
  headerSubtitle: {
    fontSize: 11,
    color: "#777777",
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#f5f5f5",
    alignItems: "center",
    justifyContent: "center",
  },
  selectedBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#e8f4f0",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#d5ebe4",
  },
  selectedThumb: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: "#ffffff",
  },
  selectedBannerText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.forest,
  },
  removeBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#fde8e8",
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  removeBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#c44545",
  },
  tabsRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#eeeeee",
    backgroundColor: "#fafafa",
  },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabBtnActive: {
    borderBottomColor: colors.forest,
    backgroundColor: "#ffffff",
  },
  tabBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#666666",
  },
  tabBtnTextActive: {
    color: colors.forest,
    fontWeight: "800",
  },
  tabContent: {
    flex: 1,
    padding: 14,
  },

  // Gallery Option
  galleryContent: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 20,
    gap: 16,
  },
  uploadBigCard: {
    width: "100%",
    borderWidth: 2,
    borderColor: "#d9e5e0",
    borderStyle: "dashed",
    borderRadius: 14,
    backgroundColor: "#f8fbf9",
    alignItems: "center",
    padding: 24,
    gap: 8,
  },
  uploadIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#e8f4f0",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  uploadCardTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#1A3830",
    textAlign: "center",
  },
  uploadCardSub: {
    fontSize: 12,
    color: "#777777",
    textAlign: "center",
    maxWidth: 320,
    lineHeight: 16,
  },
  chooseFilePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.forest,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    marginTop: 8,
  },
  chooseFilePillText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  cameraRowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: "#f0f6f3",
  },
  cameraRowBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.forest,
  },

  // Library & Web Option
  searchBarWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#e0e0e0",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#fcfcfc",
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: "#222222",
    padding: 0,
  },
  searchActionBtn: {
    backgroundColor: colors.forest,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
  },
  searchActionBtnText: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "800",
  },
  pasteUrlBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#e5e5e5",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: "#f8f8f8",
    marginBottom: 10,
  },
  pasteUrlBtn: {
    backgroundColor: "#333333",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 5,
  },
  pasteUrlBtnText: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
  },
  categoryPillsScroll: {
    flexGrow: 0,
    flexShrink: 0,
    height: 40,
    marginBottom: 8,
  },
  categoryPillsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  categoryPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#f0f0f0",
  },
  categoryPillActive: {
    backgroundColor: colors.forest,
  },
  categoryPillText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#555555",
  },
  categoryPillTextActive: {
    color: "#ffffff",
  },
  symbolsScroll: {
    flex: 1,
  },
  symbolsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingBottom: 16,
  },
  symbolCard: {
    width: "23%",
    minWidth: 70,
    aspectRatio: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#ebebeb",
    backgroundColor: "#fbfbfb",
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    position: "relative",
  },
  symbolCardSelected: {
    borderColor: colors.forest,
    borderWidth: 2,
    backgroundColor: "#e8f4f0",
  },
  symbolImg: {
    width: "72%",
    height: "72%",
  },
  symbolName: {
    fontSize: 9.5,
    fontWeight: "700",
    color: "#333333",
    textAlign: "center",
    marginTop: 2,
  },
  checkBadge: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.forest,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 32,
  },
  loadingText: {
    fontSize: 12,
    color: "#666666",
    fontWeight: "600",
  },
  emptyWrap: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 36,
  },
  emptyText: {
    fontSize: 12,
    color: "#888888",
    textAlign: "center",
    maxWidth: 320,
  },
  footer: {
    borderTopWidth: 1,
    borderTopColor: "#eeeeee",
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: "flex-end",
  },
  closeFooterBtn: {
    backgroundColor: "#e8f4f0",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeFooterBtnText: {
    color: colors.forest,
    fontSize: 12,
    fontWeight: "800",
  },

  // Google / Chrome Images UI
  googleWrap: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  googleTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 8,
  },
  googleBrand: {
    paddingRight: 2,
  },
  googleBrandText: {
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  googlePillSearch: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#DFE1E5",
    paddingLeft: 14,
    paddingRight: 8,
    height: 40,
    shadowColor: "#000000",
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  googleSearchInput: {
    flex: 1,
    fontSize: 14,
    color: "#202124",
    padding: 0,
  },
  googleSearchDivider: {
    width: 1,
    height: 20,
    backgroundColor: "#DFE1E5",
    marginHorizontal: 6,
  },
  googleSearchIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  googleSubNav: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#EBEBEB",
    marginBottom: 8,
    gap: 8,
  },
  googleSubNavTabActive: {
    borderBottomWidth: 3,
    borderBottomColor: "#1A73E8",
    paddingBottom: 7,
    paddingHorizontal: 4,
  },
  googleSubNavTabTextActive: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1A73E8",
  },
  googleToolBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#F1F3F4",
    marginBottom: 5,
  },
  googleToolBtnText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#5F6368",
  },
  googleChipsScroll: {
    flexGrow: 0,
    flexShrink: 0,
    height: 36,
    marginBottom: 10,
  },
  googleChipsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  googleChip: {
    paddingHorizontal: 13,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#DADCE0",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  googleChipActive: {
    backgroundColor: "#E8F0FE",
    borderColor: "#1A73E8",
  },
  googleChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#3C4043",
  },
  googleChipTextActive: {
    color: "#1A73E8",
    fontWeight: "700",
  },
  googlePhotoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingBottom: 16,
  },
  googlePhotoCard: {
    marginBottom: 4,
  },
  googlePhotoCardSelected: {
    opacity: 0.95,
  },
  googlePhotoFrame: {
    width: "100%",
    aspectRatio: 1.2,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#F1F3F4",
    borderWidth: 1,
    borderColor: "#E8EAED",
    position: "relative",
  },
  googlePhotoImg: {
    width: "100%",
    height: "100%",
  },
  googlePhotoTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: "#202124",
    marginTop: 5,
  },
  googlePhotoSourceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  googlePhotoSource: {
    fontSize: 10.5,
    color: "#70757A",
    flex: 1,
  },
  openGoogleEmptyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#1A73E8",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    marginTop: 6,
  },
  openGoogleEmptyBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  loadMoreWrap: {
    width: "100%",
    alignItems: "center",
    paddingVertical: 10,
  },
  loadMoreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#DADCE0",
    backgroundColor: "#F8F9FA",
  },
  loadMoreBtnText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#1A73E8",
  },
});
