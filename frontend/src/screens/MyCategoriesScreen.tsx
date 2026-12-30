import React, { useEffect, useState, useMemo, useRef } from "react";
import { View, Pressable, StyleSheet, ScrollView, Modal, Image, Alert, ActivityIndicator, useWindowDimensions } from "react-native";
import Text from "../components/AppText";
import TextInput from "../components/AppTextInput";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { CustomCategory, CustomWord, TileSize } from "../types";
import { useSettings } from "../context/SettingsContext";
import { t, type TKey, wordLabel, canonicalWordEn } from "../modules/i18n";
import { playWord } from "../modules/audio";
import {
  ensureCategoriesLoaded,
  topLevelCategories,
  childCategories,
  getCategory,
  deleteCategoryDeep,
  createBlankCategory,
  createBlankCategoriesBulk,
  updateCategory,
  categoryPictureFor,
  addWord,
  addWordsBulk,
  updateWord,
  removeWord,
  setCategoryHidden,
  setWordHidden,
  cleanAndDeduplicateCategories,
  ensureBoardLanguage,
  setCategoryWordOrder,
  sortCategoryWords,
  setSeedLanguage, verbFolderLetter, isNaturalOrderCategory } from "../modules/customCategories";
import { getPictogramUrl } from "../modules/aacPictograms";
import { searchImages } from "../modules/imageSearch";
import { fillMissingPictures, findPictureForWord } from "../modules/wordPictures";
import { generateAllVerbForms, isLikelyVerb, detectVerbForm, sFormOf } from "../modules/verbForms";
import WordEditor from "../components/WordEditor";
import UniversalImagePickerModal from "../components/UniversalImagePickerModal";
import LangBadge from "../components/LangBadge";
import { startListening, stopListening, isListening } from "../modules/voice";
import VoiceMicStatus from "../components/VoiceMicStatus";
import { parseVoiceCategoryCommand, parseVoicePlan, summarizeVoicePlan, mergeVoicePlan, cleanVoiceSpeechName, getCategoryIconForName, getCategoryColorForName, type ParsedVoiceResult, type VoicePlan, type VoicePlanShelf } from "../modules/voiceCategories";
import SmartImage from "../components/SmartImage";
import { resolveBoardWordGlyph, resolveBoardWordPictureUri } from "../modules/boardPictureLoading";

const PASTEL_PALETTE = [
  "#D5E8DF", // mint
  "#FCE7D6", // peach
  "#E8E0F4", // lavender
  "#FFF0B8", // yellow
  "#D6ECFA", // sky
  "#FCD6D6", // pink
];

const SHELF_ICONS = ["💬", "♡", "😊", "⚡", "🍴", "🏛️", "✨", "🎨", "📁", "🏫", "⚽", "🛁", "🎸"];

function capWord(s: string): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatLastUsed(ts: number | undefined): string {
  if (!ts) return "Not yet";
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return "Today";
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface Props {
  onBack: () => void;
  onCreate?: () => void;
  initialCategoryId?: string;
}

export default function MyCategoriesScreen({ onBack, onCreate, initialCategoryId }: Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 720;
  // Wide layout on a not-so-wide window: slimmer shelf list, no "last used" column
  const compactTable = isWide && width < 1150;
  const { settings } = useSettings();
  const lang = settings.language;
  const tt = (k: TKey) => t(k, lang);
  // Layout never mirrors for Arabic/Urdu — same shape as English, only text changes
  const isRtl = false;

  const [ready, setReady] = useState(false);
  const [cats, setCats] = useState<CustomCategory[]>([]);
  const [selectedShelfId, setSelectedShelfId] = useState<string | null>(null);
  const [selectedSubCatId, setSelectedSubCatId] = useState<string | null>(null);
  const [shelfSearch, setShelfSearch] = useState("");
  const [wordSearch, setWordSearch] = useState("");
  const [tick, setTick] = useState(0);

  // Modals
  const [addWordOpen, setAddWordOpen] = useState(false);
  const [newWordText, setNewWordText] = useState("");
  const [newWordColor, setNewWordColor] = useState(PASTEL_PALETTE[0]);
  const [autoAddVerbForms, setAutoAddVerbForms] = useState(false);

  const [bulkWordsOpen, setBulkWordsOpen] = useState(false);
  const [bulkWordsText, setBulkWordsText] = useState("");
  const [bulkAutoVerbs, setBulkAutoVerbs] = useState(true);
  const [bulkWordColor, setBulkWordColor] = useState(PASTEL_PALETTE[0]);

  // Target category / sub-category for Add Word & Bulk Add modals
  const [modalTargetCatId, setModalTargetCatId] = useState<string | null>(null);

  const [subCatOpen, setSubCatOpen] = useState(false);
  const [subCatName, setSubCatName] = useState("");

  const [newShelfOpen, setNewShelfOpen] = useState(false);
  const [newShelfName, setNewShelfName] = useState("");
  const [newShelfIcon, setNewShelfIcon] = useState("💬");
  const [newShelfImageUri, setNewShelfImageUri] = useState<string | undefined>();
  const [newWordImageUri, setNewWordImageUri] = useState<string | undefined>();

  // Dedicated Voice Mic States for Shelf, Sub-category, and Word modals
  const [shelfVoiceActive, setShelfVoiceActive] = useState(false);
  const [subCatVoiceActive, setSubCatVoiceActive] = useState(false);
  const [wordVoiceActive, setWordVoiceActive] = useState(false);

  // Category / Shelf Edit Modal (Parent editing)
  const [editCatOpen, setEditCatOpen] = useState(false);
  const [catToEdit, setCatToEdit] = useState<CustomCategory | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [editCatIcon, setEditCatIcon] = useState("💬");
  const [editCatColor, setEditCatColor] = useState(PASTEL_PALETTE[0]);
  const [editCatImageUri, setEditCatImageUri] = useState<string | undefined>();

  // Voice Category & Word Creator Modal (Caregiver Space)
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceRawTranscript, setVoiceRawTranscript] = useState("");
  const [voiceTargetType, setVoiceTargetType] = useState<"category" | "subcategory" | "word">("category");
  const [voiceName, setVoiceName] = useState("");
  const [voiceIcon, setVoiceIcon] = useState("📁");
  const [voiceColor, setVoiceColor] = useState(PASTEL_PALETTE[0]);
  const [voiceImageUri, setVoiceImageUri] = useState<string | undefined>();
  const [voiceItems, setVoiceItems] = useState<string[]>([]);
  const [voiceSubItems, setVoiceSubItems] = useState<string[]>([]);
  // Full tree spoken in one go: shelves -> sub-categories -> words
  const [voicePlan, setVoicePlan] = useState<VoicePlan | null>(null);
  // Custom pictures picked per row of the spoken tree: row key -> imageUri
  const [voicePlanImages, setVoicePlanImages] = useState<Record<string, string>>({});
  // Pictures found online (ARASAAC) for names the offline library doesn't know: lower name -> uri
  const [voicePlanAutoImages, setVoicePlanAutoImages] = useState<Record<string, string>>({});
  const voiceAutoImageTried = useRef<Set<string>>(new Set());
  const voicePlanAtMicStart = useRef<VoicePlan | null>(null);
  // Live transcript shows instantly; the (heavier) parse waits for a short gap in the words
  const voiceParseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [voiceTypedText, setVoiceTypedText] = useState("");
  const [voiceShelfId, setVoiceShelfId] = useState<string | null>(null);
  const [voiceSubCatId, setVoiceSubCatId] = useState<string | null>(null);
  const [bulkVoiceActive, setBulkVoiceActive] = useState<"words" | "shelves" | "subcats" | null>(null);
  // Word sorting preference: 'alphabetical' (A-Z) vs 'as-spoken' (as entered/spoken)
  const [wordSortMode, setWordSortMode] = useState<"as-spoken" | "alphabetical">("as-spoken");
  const [voiceWordSortMode, setVoiceWordSortMode] = useState<"as-spoken" | "alphabetical">("as-spoken");

  // Unified Bulk Creator Modal (Words | Shelves | Sub-categories)
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkModalTab, setBulkModalTab] = useState<"words" | "shelves" | "subcats">("words");
  const [bulkShelvesText, setBulkShelvesText] = useState("");
  const [bulkSubCatsText, setBulkSubCatsText] = useState("");
  const [bulkTargetShelfId, setBulkTargetShelfId] = useState<string | null>(null);
  const [bulkWordsShelfId, setBulkWordsShelfId] = useState<string | null>(null);

  // Universal 3-Option Image Picker Target (Gallery, App Library, Chrome Search)
  const [imagePickerTarget, setImagePickerTarget] = useState<{
    type: "word" | "shelf" | "tableWord" | "bulkWord" | "bulkShelf" | "bulkSubCat" | "editCat" | "voiceCat" | "voicePlan";
    wordId?: string;
    label: string;
    currentUri?: string;
  } | null>(null);

  // Bulk Custom Images Mapping: name -> imageUri
  const [bulkWordsImages, setBulkWordsImages] = useState<Record<string, string>>({});
  const [bulkShelvesImages, setBulkShelvesImages] = useState<Record<string, string>>({});
  const [bulkSubCatsImages, setBulkSubCatsImages] = useState<Record<string, string>>({});

  // Working Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<{
    type: "shelf" | "word";
    id: string;
    name: string;
  } | null>(null);

  const [editorWord, setEditorWord] = useState<CustomWord | null>(null);

  const refresh = () => {
    cleanAndDeduplicateCategories();
    const list = topLevelCategories();
    setCats(list);
    setTick((t) => t + 1);
    if (!selectedShelfId && list.length > 0) {
      const core = list.find((c) => {
        const en = (canonicalWordEn(c.name) || c.name).toLowerCase();
        return en === "core" || c.name === "أساسي" || c.name === "بنیادی";
      });
      const chosen = core ? core : list[0];
      setSelectedShelfId(chosen.id);
      const subs = childCategories(chosen.id);
      setSelectedSubCatId(subs.length > 0 ? subs[0].id : null);
    }
  };

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    ensureCategoriesLoaded().then(() => {
      if (!alive) return;
      // the loading screen paints first; preparing a big board can take a moment
      timer = setTimeout(() => {
        setSeedLanguage(lang);
        ensureBoardLanguage(lang); // only when the language really changed: translating the whole board is slow
        refresh();
        setReady(true);
      }, 0);
    });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [lang]);

  // Jump to initial category if opened directly from AAC Board "Edit"
  useEffect(() => {
    if (!initialCategoryId || cats.length === 0) return;
    const topMatch = cats.find((c) => c.id === initialCategoryId);
    if (topMatch) {
      setSelectedShelfId(topMatch.id);
      setSelectedSubCatId(null);
      return;
    }
    for (const top of cats) {
      const subs = childCategories(top.id);
      const subMatch = subs.find((sc) => sc.id === initialCategoryId);
      if (subMatch) {
        setSelectedShelfId(top.id);
        setSelectedSubCatId(subMatch.id);
        return;
      }
    }
  }, [initialCategoryId, cats]);

  // Selected shelf
  const currentShelf = useMemo(() => {
    if (!selectedShelfId && cats.length > 0) return cats[0];
    return cats.find((c) => c.id === selectedShelfId) || cats[0] || null;
  }, [cats, selectedShelfId, tick]);

  // Subcategories of selected shelf
  const subCats = useMemo(() => {
    if (!currentShelf) return [];
    const out: CustomCategory[] = [];
    for (const sc of childCategories(currentShelf.id)) {
      out.push(sc);
      for (const nsc of childCategories(sc.id)) out.push(nsc);
    }
    return out;
  }, [currentShelf, tick]);

  // Selected shelf for Bulk Words tab
  const targetWordsShelf = useMemo(() => {
    if (bulkWordsShelfId) {
      const found = cats.find((c) => c.id === bulkWordsShelfId);
      if (found) return found;
    }
    return currentShelf || cats[0] || null;
  }, [bulkWordsShelfId, cats, currentShelf]);

  // Sub-categories of selected shelf for Bulk Words tab
  const targetWordsSubCats = useMemo(() => {
    if (!targetWordsShelf) return [];
    return childCategories(targetWordsShelf.id);
  }, [targetWordsShelf, tick]);

  // Selected shelf for Voice Add modal
  const voiceTargetShelf = useMemo(() => {
    if (voiceShelfId) {
      const found = cats.find((c) => c.id === voiceShelfId);
      if (found) return found;
    }
    return currentShelf || cats[0] || null;
  }, [voiceShelfId, cats, currentShelf]);

  // Sub-categories of selected shelf for Voice Add modal
  const voiceTargetSubCats = useMemo(() => {
    if (!voiceTargetShelf) return [];
    return childCategories(voiceTargetShelf.id);
  }, [voiceTargetShelf, tick]);

  // Flat list of the spoken tree (shelf -> sub-category -> words), one row per item like Bulk Creator
  const voicePlanRows = useMemo(() => {
    const rows: { key: string; kind: "shelf" | "sub" | "word"; name: string; parent: string; level: number }[] = [];
    if (!voicePlan) return rows;
    const selectedShelfName = voiceTargetShelf?.name || currentShelf?.name || "Selected shelf";
    const selectedSubName =
      (voiceSubCatId && getCategory(voiceSubCatId)?.name) || selectedShelfName;

    voicePlan.shelves.forEach((shelf) => {
      const shelfName = shelf.name || selectedShelfName;
      if (shelf.name !== null) {
        rows.push({ key: shelf.id, kind: "shelf", name: shelf.name, parent: "", level: 0 });
      }
      const base = shelf.name !== null ? 1 : 0;
      const wordParent = shelf.name !== null ? shelfName : selectedSubName;
      shelf.words.forEach((w) => rows.push({ key: w.id, kind: "word", name: w.name, parent: wordParent, level: base }));
      shelf.subs.forEach((sub) => {
        rows.push({ key: sub.id, kind: "sub", name: sub.name, parent: shelfName, level: base });
        sub.words.forEach((w) =>
          rows.push({ key: w.id, kind: "word", name: w.name, parent: sub.name || "…", level: base + 1 }),
        );
      });
    });
    return rows;
  }, [voicePlan, voiceTargetShelf, currentShelf, voiceSubCatId, voiceTargetSubCats]);

  /** Apply a caregiver edit to the spoken tree. Editing stops the mic so voice can't overwrite the fix. */
  function editVoicePlan(mutate: (shelves: VoicePlanShelf[]) => void) {
    if (voiceListening) stopVoiceCapture();
    setVoicePlan((prev) => {
      if (!prev) return prev;
      const shelves = prev.shelves.map((s) => ({
        ...s,
        words: s.words.map((w) => ({ ...w })),
        subs: s.subs.map((b) => ({ ...b, words: b.words.map((w) => ({ ...w })) })),
      }));
      mutate(shelves);
      const kept = shelves.filter((s) => s.name !== null || s.subs.length > 0 || s.words.length > 0);
      return kept.length > 0 ? summarizeVoicePlan(kept) : null;
    });
  }

  function renameVoiceNode(id: string, name: string) {
    editVoicePlan((shelves) => {
      for (const s of shelves) {
        if (s.id === id) s.name = name;
        s.words.forEach((w) => { if (w.id === id) w.name = name; });
        for (const b of s.subs) {
          if (b.id === id) b.name = name;
          b.words.forEach((w) => { if (w.id === id) w.name = name; });
        }
      }
    });
  }

  function removeVoiceNode(id: string) {
    editVoicePlan((shelves) => {
      const idx = shelves.findIndex((s) => s.id === id);
      if (idx !== -1) shelves.splice(idx, 1);
      for (const s of shelves) {
        s.words = s.words.filter((w) => w.id !== id);
        s.subs = s.subs.filter((b) => b.id !== id);
        s.subs.forEach((b) => { b.words = b.words.filter((w) => w.id !== id); });
      }
    });
  }

  /** "+ Sub-category" on a shelf row, "+ Word" on a sub-category row. Starts empty, ready to type. */
  function addVoiceChild(parentId: string, kind: "sub" | "word") {
    const id = `${parentId}.n${Date.now()}`;
    editVoicePlan((shelves) => {
      for (const s of shelves) {
        if (s.id === parentId && kind === "sub") s.subs.push({ id, name: "", words: [] });
        if (s.id === parentId && kind === "word") s.words.push({ id, name: "" });
        for (const b of s.subs) {
          if (b.id === parentId) b.words.push({ id, name: "" });
        }
      }
    });
  }

  /** One-level list (only shelves, only sub-categories or only words): switch what the items become. */
  function retypeFlatVoicePlan(type: "category" | "subcategory" | "word") {
    if (!voicePlan || voicePlan.nested) return;
    const names = voicePlanRows.map((r) => r.name).filter((n) => n.trim());
    const shelves: VoicePlanShelf[] =
      type === "category"
        ? names.map((n, i) => ({ id: `s${i}`, name: n, subs: [], words: [] }))
        : type === "subcategory"
        ? [{ id: "s0", name: null, subs: names.map((n, j) => ({ id: `s0.b${j}`, name: n, words: [] })), words: [] }]
        : [{ id: "s0", name: null, subs: [], words: names.map((n, k) => ({ id: `s0.w${k}`, name: n })) }];
    setVoicePlanImages({});
    setVoicePlan(shelves.length > 0 ? summarizeVoicePlan(shelves) : null);
  }

  /** Automatic picture for a spoken item: offline pictogram first, then the online match. */
  function voiceAutoImage(name: string): string | undefined {
    return getPictogramUrl(name) || voicePlanAutoImages[name.trim().toLowerCase()] || undefined;
  }

  // Names with no offline pictogram: look them up online once (debounced while the user is still speaking)
  useEffect(() => {
    const missing = voicePlanRows
      .map((r) => r.name.trim().toLowerCase())
      .filter((n) => n && !getPictogramUrl(n) && !voiceAutoImageTried.current.has(n));
    if (missing.length === 0) return;
    const timer = setTimeout(() => {
      missing.forEach((n) => {
        voiceAutoImageTried.current.add(n);
        findPictureForWord(n)
          .then((uri) => {
            if (uri) setVoicePlanAutoImages((prev) => ({ ...prev, [n]: uri }));
          })
          .catch(() => {});
      });
    }, 700);
    return () => clearTimeout(timer);
  }, [voicePlanRows]);

  // Words without a picture in the open category get one found online (once per word)
  useEffect(() => {
    const id = selectedSubCatId || currentShelf?.id;
    if (!id) return;
    void fillMissingPictures([id]).then((n) => {
      if (n > 0) refresh();
    });
  }, [selectedSubCatId, currentShelf?.id]);

  // Active category being viewed/edited (either a selected sub-category or the main shelf)
  const activeCategory = useMemo(() => {
    if (selectedSubCatId) {
      const found = subCats.find((sc) => sc.id === selectedSubCatId);
      if (found) return found;
    }
    return currentShelf;
  }, [currentShelf, subCats, selectedSubCatId]);

  // Owning category for word currently being edited in WordEditor
  const editorCatId = useMemo(() => {
    if (!editorWord) return activeCategory?.id || currentShelf?.id || "";
    if (activeCategory?.words?.some((w) => w.id === editorWord.id)) return activeCategory.id;
    if (currentShelf?.words?.some((w) => w.id === editorWord.id)) return currentShelf.id;
    for (const c of cats) {
      if (c.words?.some((w) => w.id === editorWord.id)) return c.id;
      const subs = childCategories(c.id);
      for (const sc of subs) {
        if (sc.words?.some((w) => w.id === editorWord.id)) return sc.id;
      }
    }
    return activeCategory?.id || currentShelf?.id || "";
  }, [editorWord, cats, activeCategory, currentShelf]);

  // Sync category sort order preference
  useEffect(() => {
    setWordSortMode(activeCategory?.wordSortOrder ?? "alphabetical");
  }, [activeCategory?.id, activeCategory?.wordSortOrder]);

  function handleToggleWordOrder(mode: "alphabetical" | "as-spoken") {
    setWordSortMode(mode);
    if (activeCategory) {
      setCategoryWordOrder(activeCategory.id, mode);
      if (!selectedSubCatId && subCats.length > 0) {
        for (const sc of subCats) {
          setCategoryWordOrder(sc.id, mode);
        }
      }
      refresh();
    }
  }

  // Filtered shelves & sub-categories for the Shelves search box (desktop + mobile)
  const shelfSearchResults = useMemo(() => {
    const q = shelfSearch.trim().toLowerCase();
    const allSubsFor = (shelfId: string): CustomCategory[] => {
      const direct = childCategories(shelfId);
      const out: CustomCategory[] = [];
      for (const sc of direct) {
        out.push(sc);
        for (const nested of childCategories(sc.id)) out.push(nested);
      }
      return out;
    };
    const matches = (c: CustomCategory) => {
      const raw = (c.name || "").toLowerCase();
      const loc = (wordLabel(c.name, lang) || "").toLowerCase();
      return raw.includes(q) || loc.includes(q);
    };
    if (!q) {
      return {
        isSearching: false,
        shelves: cats.map((cat) => ({ cat, matchedSubs: [] as CustomCategory[], catMatched: true })),
        flatMatchedSubs: [] as { shelf: CustomCategory; sub: CustomCategory }[],
      };
    }
    const shelves: { cat: CustomCategory; matchedSubs: CustomCategory[]; catMatched: boolean }[] = [];
    const flatMatchedSubs: { shelf: CustomCategory; sub: CustomCategory }[] = [];
    for (const cat of cats) {
      const catMatched = matches(cat);
      const matchedSubs = allSubsFor(cat.id).filter(matches);
      if (catMatched || matchedSubs.length > 0) {
        shelves.push({ cat, matchedSubs, catMatched });
        for (const sub of matchedSubs) flatMatchedSubs.push({ shelf: cat, sub });
      }
    }
    return { isSearching: true, shelves, flatMatchedSubs };
  }, [cats, shelfSearch, lang, tick]);

  // Filtered words in active category
  const displayWords = useMemo(() => {
    if (!activeCategory) return [];
    let sourceWords = activeCategory.words || [];

    // If viewing top-level shelf without a specific sub-category selected,
    // combine words from the shelf AND all its sub-categories so words are never hidden!
    if (!selectedSubCatId && subCats.length > 0) {
      const allWords: CustomWord[] = [...sourceWords];
      const seenIds = new Set(allWords.map((w) => w.id));
      for (const sc of subCats) {
        for (const w of sc.words) {
          if (!seenIds.has(w.id)) {
            seenIds.add(w.id);
            allWords.push(w);
          }
        }
      }
      sourceWords = allWords;
    }

    const q = wordSearch.trim().toLowerCase();
    let filtered = !q
      ? sourceWords
      : sourceWords.filter(
          (w) =>
            w.label.toLowerCase().includes(q) ||
            (w.phrase && w.phrase.toLowerCase().includes(q))
        );

    return sortCategoryWords(filtered, wordSortMode, lang);
  }, [activeCategory, selectedSubCatId, subCats, wordSearch, wordSortMode, lang, tick]);

  // Auto-detect verb forms for single word modal
  const detectedVerbForms = useMemo(() => {
    const text = newWordText.trim();
    if (!text || (text.includes(" ") && text.split(" ").length > 2)) return null;
    return generateAllVerbForms(text);
  }, [newWordText]);

  // Parsed words for bulk modal
  const parsedBulkWords = useMemo(() => {
    if (!bulkWordsText.trim()) return [];
    return bulkWordsText
      .split(/[\n,;]+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0);
  }, [bulkWordsText]);

  // Compute expected tiles count based on automatic noun vs verb detection
  const totalExpectedTiles = useMemo(() => {
    let count = 0;
    for (const pw of parsedBulkWords) {
      const vForms = generateAllVerbForms(pw);
      if (vForms) count += 4;
      else count += 1;
    }
    return count;
  }, [parsedBulkWords]);

  interface ParsedBulkShelf {
    name: string;
    subcats: string[];
    icon: string;
    color: string;
  }

  const parsedBulkShelves = useMemo<ParsedBulkShelf[]>(() => {
    if (!bulkShelvesText.trim()) return [];
    const lines = bulkShelvesText.split(/\n+/);
    const results: ParsedBulkShelf[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line.includes(":") || line.includes(">")) {
        const parts = line.split(/[:>]/);
        const parentName = capWord(parts[0].trim());
        const subList = parts.slice(1).join(":")
          .split(/[,;]+/)
          .map((s) => capWord(s.trim()))
          .filter(Boolean);

        if (parentName) {
          results.push({
            name: parentName,
            subcats: subList,
            icon: getCategoryIconForName(parentName),
            color: getCategoryColorForName(parentName),
          });
        }
      } else {
        const items = line.split(/[,;]+/).map((s) => capWord(s.trim())).filter(Boolean);
        for (const item of items) {
          results.push({
            name: item,
            subcats: [],
            icon: getCategoryIconForName(item),
            color: getCategoryColorForName(item),
          });
        }
      }
    }
    return results;
  }, [bulkShelvesText]);

  const parsedBulkSubCats = useMemo<string[]>(() => {
    if (!bulkSubCatsText.trim()) return [];
    return bulkSubCatsText
      .split(/[\n,;]+/)
      .map((s) => capWord(s.trim()))
      .filter(Boolean);
  }, [bulkSubCatsText]);

  function handleCreateBulkShelves() {
    if (parsedBulkShelves.length === 0) return;

    let firstCreatedId: string | null = null;
    for (const shelf of parsedBulkShelves) {
      const shelfImg = bulkShelvesImages[shelf.name] || getPictogramUrl(shelf.name) || undefined;
      const createdShelf = createBlankCategory({
        name: shelf.name,
        icon: shelf.icon,
        color: shelf.color,
        imageUri: shelfImg,
      });
      if (!firstCreatedId) firstCreatedId = createdShelf.id;

      if (shelf.subcats.length > 0) {
        createBlankCategoriesBulk(
          shelf.subcats.map((scName) => ({
            name: scName,
            parentCategoryId: createdShelf.id,
            icon: getCategoryIconForName(scName),
            color: shelf.color,
            imageUri: bulkSubCatsImages[scName] || getPictogramUrl(scName) || undefined,
          }))
        );
      }
    }

    if (firstCreatedId) {
      setSelectedShelfId(firstCreatedId);
      setSelectedSubCatId(null);
    }
    setBulkShelvesText("");
    setBulkShelvesImages({});
    setBulkSubCatsImages({});
    setBulkModalOpen(false);
    refresh();
  }

  function handleCreateBulkSubCats() {
    const targetShelf = (bulkTargetShelfId ? cats.find((c) => c.id === bulkTargetShelfId) : null) || currentShelf;
    if (!targetShelf || parsedBulkSubCats.length === 0) return;

    const createdList = createBlankCategoriesBulk(
      parsedBulkSubCats.map((scName) => ({
        name: scName,
        parentCategoryId: targetShelf.id,
        icon: getCategoryIconForName(scName),
        color: targetShelf.color,
        imageUri: bulkSubCatsImages[scName] || getPictogramUrl(scName) || undefined,
      }))
    );

    if (createdList.length > 0) {
      setSelectedShelfId(targetShelf.id);
      setSelectedSubCatId(createdList[0].id);
    }
    setBulkSubCatsText("");
    setBulkSubCatsImages({});
    setBulkModalOpen(false);
    setBulkWordsOpen(false);
    refresh();
  }

  function openBulkModal(tab: "words" | "shelves" | "subcats" = "words") {
    setBulkModalTab(tab);
    if (tab === "words") {
      const initialShelf = currentShelf || cats[0] || null;
      const initialShelfId = initialShelf?.id || null;
      setBulkWordsShelfId(initialShelfId);
      const subs = initialShelf ? childCategories(initialShelf.id) : [];
      // the open sub-category, else straight into the open category (never its first sub-category)
      setModalTargetCatId(selectedSubCatId && subs.some((s) => s.id === selectedSubCatId) ? selectedSubCatId : initialShelfId);
    } else if (tab === "subcats") {
      setBulkTargetShelfId(currentShelf?.id || (cats[0] ? cats[0].id : null));
    }
    setBulkWordsOpen(true);
    setBulkModalOpen(true);
  }

  function executeDelete() {
    if (!deleteTarget) return;
    if (deleteTarget.type === "shelf") {
      deleteCategoryDeep(deleteTarget.id);
      if (selectedShelfId === deleteTarget.id) {
        const remaining = cats.filter((c) => c.id !== deleteTarget.id);
        setSelectedShelfId(remaining[0]?.id || null);
        setSelectedSubCatId(null);
      } else if (selectedSubCatId === deleteTarget.id) {
        setSelectedSubCatId(null);
      }
    } else {
      if (activeCategory) {
        removeWord(activeCategory.id, deleteTarget.id);
      }
    }
    setDeleteTarget(null);
    refresh();
  }

  function handleCreateShelf() {
    const raw = newShelfName.trim();
    if (!raw) return;
    const names = raw
      .split(/[\n,;]+/)
      .map((n) => n.trim().replace(/[.,!?;:]+$/, "").trim())
      .filter((n) => n.length > 0);
    if (names.length === 0) return;

    if (names.length === 1) {
      const customImg = newShelfImageUri || bulkShelvesImages[names[0]] || bulkShelvesImages[names[0].toLowerCase()];
      const cat = createBlankCategory({
        name: names[0],
        icon: newShelfIcon,
        color: "#235E50",
        imageUri: customImg || getPictogramUrl(names[0]) || undefined,
      });
      setSelectedShelfId(cat.id);
    } else {
      const created = createBlankCategoriesBulk(
        names.map((n) => {
          const customImg = bulkShelvesImages[n] || bulkShelvesImages[n.toLowerCase()];
          return {
            name: n,
            icon: getCategoryIconForName(n) || newShelfIcon,
            color: "#235E50",
            imageUri: customImg || getPictogramUrl(n) || undefined,
          };
        })
      );
      if (created.length > 0) {
        setSelectedShelfId(created[0].id);
      }
    }

    setNewShelfOpen(false);
    setNewShelfName("");
    setNewShelfImageUri(undefined);
    setBulkShelvesImages({});
    refresh();
  }

  function handleCreateSubCategory() {
    const raw = subCatName.trim();
    if (!raw || !currentShelf) return;
    const names = raw
      .split(/[\n,;]+/)
      .map((n) => n.trim())
      .filter((n) => n.length > 0);
    if (names.length === 0) return;

    let createdId: string | null = null;
    if (names.length === 1) {
      const customImg = bulkSubCatsImages[names[0]] || bulkSubCatsImages[names[0].toLowerCase()];
      const cat = createBlankCategory({
        name: names[0],
        parentCategoryId: currentShelf.id,
        icon: currentShelf.icon,
        color: currentShelf.color,
        imageUri: customImg || getPictogramUrl(names[0]) || undefined,
      });
      createdId = cat.id;
    } else {
      const createdList = createBlankCategoriesBulk(
        names.map((n) => {
          const customImg = bulkSubCatsImages[n] || bulkSubCatsImages[n.toLowerCase()];
          return {
            name: n,
            parentCategoryId: currentShelf.id,
            icon: currentShelf.icon,
            color: currentShelf.color,
            imageUri: customImg || getPictogramUrl(n) || undefined,
          };
        })
      );
      if (createdList.length > 0) {
        createdId = createdList[0].id;
      }
    }

    setSubCatOpen(false);
    setSubCatName("");
    if (createdId) {
      setSelectedSubCatId(createdId);
    }
    refresh();
  }

  function toggleShelfVoice() {
    if (shelfVoiceActive) {
      stopListening();
      setShelfVoiceActive(false);
      return;
    }
    stopListening();
    setSubCatVoiceActive(false);
    setWordVoiceActive(false);
    setShelfVoiceActive(true);

    const recognitionLang = lang.startsWith("ur") ? "ur-PK" : lang.startsWith("ar") ? "ar-SA" : lang;
    startListening({
      lang: recognitionLang,
      accumulate: true,
      onPartial: (text) => handleShelfVoiceInput(text),
      onFinal: (text) => handleShelfVoiceInput(text),
      onError: (message) => {
        setShelfVoiceActive(false);
        Alert.alert("Voice input", message);
      },
      onEnd: () => setShelfVoiceActive(false),
    });
  }

  function handleShelfVoiceInput(rawText: string) {
    if (!rawText.trim()) return;
    const parsed = parseVoiceCategoryCommand(rawText, { forceIntent: "category" });
    const items = parsed.items.length > 0 ? parsed.items : [parsed.cleanName];
    setNewShelfName(items.join(", "));
    if (parsed.icon && (!newShelfIcon || newShelfIcon === "💬")) {
      setNewShelfIcon(parsed.icon);
    }
    if (parsed.imageUri && !newShelfImageUri) {
      setNewShelfImageUri(parsed.imageUri);
    }
  }

  function toggleSubCatVoice() {
    if (subCatVoiceActive) {
      stopListening();
      setSubCatVoiceActive(false);
      return;
    }
    stopListening();
    setShelfVoiceActive(false);
    setWordVoiceActive(false);
    setSubCatVoiceActive(true);

    const recognitionLang = lang.startsWith("ur") ? "ur-PK" : lang.startsWith("ar") ? "ar-SA" : lang;
    startListening({
      lang: recognitionLang,
      accumulate: true,
      onPartial: (text) => handleSubCatVoiceInput(text),
      onFinal: (text) => handleSubCatVoiceInput(text),
      onError: (message) => {
        setSubCatVoiceActive(false);
        Alert.alert("Voice input", message);
      },
      onEnd: () => setSubCatVoiceActive(false),
    });
  }

  function handleSubCatVoiceInput(rawText: string) {
    if (!rawText.trim()) return;
    const parsed = parseVoiceCategoryCommand(rawText, { forceIntent: "subcategory" });
    const items = parsed.items.length > 0 ? parsed.items : [parsed.cleanName];
    setSubCatName(items.join(", "));
  }

  function toggleWordVoice() {
    if (wordVoiceActive) {
      stopListening();
      setWordVoiceActive(false);
      return;
    }
    stopListening();
    setShelfVoiceActive(false);
    setSubCatVoiceActive(false);
    setWordVoiceActive(true);

    const recognitionLang = lang.startsWith("ur") ? "ur-PK" : lang.startsWith("ar") ? "ar-SA" : lang;
    startListening({
      lang: recognitionLang,
      accumulate: true,
      onPartial: (text) => handleWordVoiceInput(text),
      onFinal: (text) => handleWordVoiceInput(text),
      onError: (message) => {
        setWordVoiceActive(false);
        Alert.alert("Voice input", message);
      },
      onEnd: () => setWordVoiceActive(false),
    });
  }

  function handleWordVoiceInput(rawText: string) {
    if (!rawText.trim()) return;
    const parsed = parseVoiceCategoryCommand(rawText, { forceIntent: "words" });
    const items = parsed.items.length > 0 ? parsed.items : [parsed.cleanName];
    setNewWordText(items.join(", "));
    if (items.length === 1) {
      const pic = getPictogramUrl(items[0]);
      if (pic && !newWordImageUri) {
        setNewWordImageUri(pic);
      }
    }
  }

  function openAddWordUnified() {
    // the open sub-category, else straight into the open category
    if (selectedSubCatId) {
      setModalTargetCatId(selectedSubCatId);
    } else if (currentShelf) {
      setModalTargetCatId(currentShelf.id);
    }
    setNewWordText("");
    setNewWordImageUri(undefined);
    setNewWordColor(PASTEL_PALETTE[0]);
    setAutoAddVerbForms(false);
    setWordVoiceActive(false);
    setAddWordOpen(true);
  }

  function handleCreateWord() {
    const raw = newWordText.trim();
    if (!raw) return;

    let targetCat =
      (modalTargetCatId ? getCategory(modalTargetCatId) : null) ||
      (selectedSubCatId ? getCategory(selectedSubCatId) : null) ||
      currentShelf;

    if (!targetCat) {
      Alert.alert("Category Required", "Please select or create a category first.");
      return;
    }

    const words = raw
      .split(/[\n,;]+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0);

    if (words.length === 0) return;

    if (words.length === 1) {
      const text = words[0];
      const imgUri = newWordImageUri || getPictogramUrl(text) || undefined;
      const vForms = detectedVerbForms || generateAllVerbForms(text);

      if (vForms && autoAddVerbForms) {
        const form1 = capWord(vForms.base);
        const form2 = capWord(vForms.past);
        const form3 = capWord(vForms.participle);
        const form4 = capWord(vForms.continuous);

        const formsToAdd: {
          label: string;
          phrase: string;
          verbFormTag: "1st" | "s" | "2nd" | "3rd" | "4th";
        }[] = [
          { label: form1, phrase: form1, verbFormTag: "1st" },
          { label: capWord(sFormOf(vForms.base)), phrase: capWord(sFormOf(vForms.base)), verbFormTag: "s" },
          { label: form2, phrase: form2, verbFormTag: "2nd" },
          { label: form3, phrase: form3, verbFormTag: "3rd" },
          { label: form4, phrase: form4, verbFormTag: "4th" },
        ];

        let actualTargetCatId = targetCat.id;
        const isActionsShelf =
          /action|verb/.test((canonicalWordEn(targetCat.name) || targetCat.name).toLowerCase()) ||
          /action|verb/.test((canonicalWordEn(currentShelf?.name || "") || currentShelf?.name || "").toLowerCase());

        if (isActionsShelf) {
          const letter = (vForms.base[0] || "A").toUpperCase();
          const subName = `Verbs ${letter}`;
          const existingSub = subCats.find((sc) => sc.name.toLowerCase() === subName.toLowerCase());
          if (existingSub) {
            actualTargetCatId = existingSub.id;
          } else {
            const actionsShelf = /action|verb/.test((canonicalWordEn(currentShelf?.name || "") || currentShelf?.name || "").toLowerCase()) ? currentShelf : targetCat;
            const allSubs = childCategories(actionsShelf.id);
            const found = allSubs.find((sc) => sc.name.toLowerCase() === subName.toLowerCase());
            if (found) {
              actualTargetCatId = found.id;
            } else {
              const created = createBlankCategory({
                name: subName,
                parentCategoryId: actionsShelf.id,
                icon: "⚡",
                color: actionsShelf.color || "#c98a3d",
              });
              actualTargetCatId = created.id;
            }
          }
        }

        addWordsBulk(
          actualTargetCatId,
          formsToAdd.map((f) => ({
            label: f.label,
            phrase: f.phrase,
            color: newWordColor,
            emoji: vForms.emoji || "⚡",
            imageUri: imgUri || getPictogramUrl(f.label) || getPictogramUrl(form1) || undefined,
            size: "md" as TileSize,
            useTextToSpeech: true,
            verbFormTag: f.verbFormTag,
            verbForms: vForms,
          }))
        );
        setSelectedSubCatId(actualTargetCatId);
      } else {
        const cLabel = capWord(text);
        addWord(targetCat.id, {
          label: cLabel,
          phrase: cLabel,
          color: newWordColor,
          emoji: "🔹",
          imageUri: imgUri,
          size: "md" as TileSize,
          useTextToSpeech: true,
        });
        if (targetCat.parentCategoryId) {
          setSelectedSubCatId(targetCat.id);
        }
      }
    } else {
      // Bulk words addition
      const wordsToInsert: {
        label: string;
        phrase: string;
        color: string;
        emoji: string;
        imageUri?: string;
        size: TileSize;
        useTextToSpeech: boolean;
        verbForms?: CustomWord["verbForms"];
        verbFormTag?: "1st" | "s" | "2nd" | "3rd" | "4th";
      }[] = [];

      const seenLabels = new Set<string>();

      for (const item of words) {
        const vForms = generateAllVerbForms(item);
        if (vForms && autoAddVerbForms) {
          const form1 = capWord(vForms.base);
          const form2 = capWord(vForms.past);
          const form3 = capWord(vForms.participle);
          const form4 = capWord(vForms.continuous);
          const forms: { label: string; verbFormTag: "1st" | "s" | "2nd" | "3rd" | "4th" }[] = [
            { label: form1, verbFormTag: "1st" },
            { label: capWord(sFormOf(vForms.base)), verbFormTag: "s" },
            { label: form2, verbFormTag: "2nd" },
            { label: form3, verbFormTag: "3rd" },
            { label: form4, verbFormTag: "4th" },
          ];
          for (const f of forms) {
            const key = `${f.verbFormTag}::${f.label.toLowerCase()}`;
            if (!seenLabels.has(key)) {
              seenLabels.add(key);
              const customImg = bulkWordsImages[item] || bulkWordsImages[item.toLowerCase()];
              wordsToInsert.push({
                label: f.label,
                phrase: f.label,
                color: newWordColor,
                emoji: vForms.emoji || "⚡",
                imageUri: customImg || getPictogramUrl(f.label) || getPictogramUrl(form1) || undefined,
                size: "md" as TileSize,
                useTextToSpeech: true,
                verbForms: vForms,
                verbFormTag: f.verbFormTag,
              });
            }
          }
        } else {
          const cLabel = capWord(item);
          const lower = cLabel.toLowerCase();
          const customImg = bulkWordsImages[item] || bulkWordsImages[item.toLowerCase()] || bulkWordsImages[cLabel];
          if (!seenLabels.has(lower)) {
            seenLabels.add(lower);
            wordsToInsert.push({
              label: cLabel,
              phrase: cLabel,
              color: newWordColor,
              emoji: "🔹",
              imageUri: customImg || getPictogramUrl(cLabel) || undefined,
              size: "md" as TileSize,
              useTextToSpeech: true,
            });
          }
        }
      }

      if (wordsToInsert.length > 0) {
        addWordsBulk(targetCat.id, wordsToInsert);
      }
      if (targetCat.parentCategoryId) {
        setSelectedSubCatId(targetCat.id);
      }
    }

    stopListening();
    setWordVoiceActive(false);
    setAddWordOpen(false);
    setNewWordText("");
    setNewWordImageUri(undefined);
    setNewWordColor(PASTEL_PALETTE[0]);
    refresh();
  }

  function handleBulkAddWords() {
    let targetCat: CustomCategory | undefined = undefined;
    if (modalTargetCatId) {
      targetCat = getCategory(modalTargetCatId);
    }
    // the chosen sub-category, or straight into the category
    if (!targetCat) targetCat = targetWordsShelf || currentShelf || undefined;
    if (!bulkWordsText.trim() || !targetCat) return;

    const items = bulkWordsText
      .split(/[\n,;]+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0);

    if (items.length === 0) return;

    const wordsToInsert: {
      label: string;
      phrase: string;
      color: string;
      emoji: string;
      imageUri?: string;
      size: TileSize;
      useTextToSpeech: boolean;
      verbForms?: CustomWord["verbForms"];
      verbFormTag?: "1st" | "s" | "2nd" | "3rd" | "4th";
    }[] = [];

    const seenLabels = new Set<string>();

    for (const item of items) {
      const customImg = bulkWordsImages[item] || bulkWordsImages[item.toLowerCase()];
      const vForms = generateAllVerbForms(item);
      if (vForms) {
        const form1 = capWord(vForms.base);
        const form2 = capWord(vForms.past);
        const form3 = capWord(vForms.participle);
        const form4 = capWord(vForms.continuous);

        const forms: { label: string; verbFormTag: "1st" | "s" | "2nd" | "3rd" | "4th" }[] = [
          { label: form1, verbFormTag: "1st" },
          { label: capWord(sFormOf(vForms.base)), verbFormTag: "s" },
          { label: form2, verbFormTag: "2nd" },
          { label: form3, verbFormTag: "3rd" },
          { label: form4, verbFormTag: "4th" },
        ];
        for (const f of forms) {
          const key = `${f.verbFormTag}::${f.label.toLowerCase()}`;
          if (!seenLabels.has(key)) {
            seenLabels.add(key);
            wordsToInsert.push({
              label: f.label,
              phrase: f.label,
              color: bulkWordColor,
              emoji: vForms.emoji || "⚡",
              imageUri: customImg || getPictogramUrl(f.label) || getPictogramUrl(form1) || undefined,
              size: "md" as TileSize,
              useTextToSpeech: true,
              verbForms: vForms,
              verbFormTag: f.verbFormTag,
            });
          }
        }
      } else {
        const cLabel = capWord(item);
        const lower = cLabel.toLowerCase();
        if (!seenLabels.has(lower)) {
          seenLabels.add(lower);
          wordsToInsert.push({
            label: cLabel,
            phrase: cLabel,
            color: bulkWordColor,
            emoji: "🔹",
            imageUri: customImg || getPictogramUrl(cLabel) || undefined,
            size: "md" as TileSize,
            useTextToSpeech: true,
          });
        }
      }
    }

    addWordsBulk(targetCat.id, wordsToInsert);
    if (targetWordsShelf) {
      setSelectedShelfId(targetWordsShelf.id);
      setSelectedSubCatId(targetCat.id === targetWordsShelf.id ? null : targetCat.id);
    }

    setBulkWordsOpen(false);
    setBulkWordsText("");
    setBulkWordsImages({});
    refresh();
  }

  function openEditCategory(cat: CustomCategory) {
    setCatToEdit(cat);
    setEditCatName(cat.name);
    setEditCatIcon(cat.icon || "📁");
    setEditCatColor(cat.color || PASTEL_PALETTE[0]);
    setEditCatImageUri(categoryPictureFor(cat).uri);
    setEditCatOpen(true);
  }

  function handleSaveEditCategory() {
    if (!catToEdit) return;
    const trimmed = editCatName.trim();
    if (!trimmed) return;
    updateCategory(catToEdit.id, {
      name: trimmed,
      icon: editCatIcon,
      color: editCatColor,
      imageUri: editCatImageUri,
    });
    setEditCatOpen(false);
    setCatToEdit(null);
    refresh();
  }

  function handleImageSelected(uri: string) {
    if (!imagePickerTarget) return;
    if (imagePickerTarget.type === "word") {
      setNewWordImageUri(uri);
    } else if (imagePickerTarget.type === "shelf") {
      setNewShelfImageUri(uri);
    } else if (imagePickerTarget.type === "editCat") {
      setEditCatImageUri(uri);
    } else if (imagePickerTarget.type === "voiceCat") {
      setVoiceImageUri(uri);
    } else if (imagePickerTarget.type === "voicePlan") {
      setVoicePlanImages((prev) => ({ ...prev, [imagePickerTarget.label]: uri }));
    } else if (imagePickerTarget.type === "tableWord" && imagePickerTarget.wordId) {
      updateWord(activeCategory?.id || currentShelf?.id || "", imagePickerTarget.wordId, { imageUri: uri });
      refresh();
    } else if (imagePickerTarget.type === "bulkWord") {
      setBulkWordsImages((prev) => ({ ...prev, [imagePickerTarget.label]: uri }));
    } else if (imagePickerTarget.type === "bulkShelf") {
      setBulkShelvesImages((prev) => ({ ...prev, [imagePickerTarget.label]: uri }));
    } else if (imagePickerTarget.type === "bulkSubCat") {
      setBulkSubCatsImages((prev) => ({ ...prev, [imagePickerTarget.label]: uri }));
    }
  }

  function handleImageRemoved() {
    if (!imagePickerTarget) return;
    if (imagePickerTarget.type === "word") {
      setNewWordImageUri(undefined);
    } else if (imagePickerTarget.type === "shelf") {
      setNewShelfImageUri(undefined);
    } else if (imagePickerTarget.type === "editCat") {
      setEditCatImageUri(undefined);
    } else if (imagePickerTarget.type === "voiceCat") {
      setVoiceImageUri(undefined);
    } else if (imagePickerTarget.type === "voicePlan") {
      setVoicePlanImages((prev) => {
        const next = { ...prev };
        delete next[imagePickerTarget.label];
        return next;
      });
    } else if (imagePickerTarget.type === "tableWord" && imagePickerTarget.wordId) {
      updateWord(activeCategory?.id || currentShelf?.id || "", imagePickerTarget.wordId, { imageUri: undefined });
      refresh();
    } else if (imagePickerTarget.type === "bulkWord") {
      setBulkWordsImages((prev) => {
        const next = { ...prev };
        delete next[imagePickerTarget.label];
        return next;
      });
    } else if (imagePickerTarget.type === "bulkShelf") {
      setBulkShelvesImages((prev) => {
        const next = { ...prev };
        delete next[imagePickerTarget.label];
        return next;
      });
    } else if (imagePickerTarget.type === "bulkSubCat") {
      setBulkSubCatsImages((prev) => {
        const next = { ...prev };
        delete next[imagePickerTarget.label];
        return next;
      });
    }
  }

  function openVoiceAdd() {
    setVoiceRawTranscript("");
    setVoiceName("");
    setVoiceIcon("📁");
    setVoiceColor(PASTEL_PALETTE[0]);
    setVoiceImageUri(undefined);
    setVoiceItems([]);
    setVoiceSubItems([]);
    setVoicePlan(null);
    setVoicePlanImages({});
    voicePlanAtMicStart.current = null;
    voiceAutoImageTried.current = new Set();
    setVoiceTargetType("word");
    const initialShelf = currentShelf || cats[0] || null;
    setVoiceShelfId(initialShelf?.id || null);
    const subs = initialShelf ? childCategories(initialShelf.id) : [];
    // words go where the parent is: the open sub-category, or straight into the open category
    setVoiceSubCatId(selectedSubCatId && subs.some((s) => s.id === selectedSubCatId) ? selectedSubCatId : null);
    setVoiceOpen(true);
    startVoiceCapture(false);
  }

  function resetVoicePlan() {
    setVoicePlan(null);
    voicePlanAtMicStart.current = null;
    setVoiceRawTranscript("");
    setVoiceName("");
    setVoiceItems([]);
    setVoiceSubItems([]);
    setVoicePlanImages({});
  }

  function startVoiceCapture(resumeFromExisting: boolean = true) {
    setVoiceListening(true);
    if (!resumeFromExisting) {
      voicePlanAtMicStart.current = null;
    } else {
      voicePlanAtMicStart.current = voicePlan;
    }
    const recognitionLang = lang.startsWith("ur") ? "ur-PK" : lang.startsWith("ar") ? "ar-SA" : lang;
    startListening({
      lang: recognitionLang,
      // Keep every sentence spoken while the mic is open (line 1 + line 2 + line 3 ...)
      accumulate: true,
      onPartial: (text) => {
        setVoiceRawTranscript(text);
        scheduleVoiceParse(text, 200);
      },
      onFinal: (text) => {
        setVoiceRawTranscript(text);
        scheduleVoiceParse(text, 0);
      },
      onError: (message) => {
        setVoiceListening(false);
        Alert.alert("Voice input", message);
      },
      onEnd: () => setVoiceListening(false),
    });
  }

  /** Typed text is understood exactly like speech and added to what was already said. */
  function submitTypedVoice() {
    const typed = voiceTypedText.trim();
    if (!typed) return;
    if (voiceListening) stopVoiceCapture();
    const combined = [voiceRawTranscript, typed].filter(Boolean).join(". ");
    setVoiceRawTranscript(combined);
    applyVoiceText(combined, true);
    setVoiceTypedText("");
  }

  function scheduleVoiceParse(text: string, delayMs: number) {
    if (voiceParseTimer.current) clearTimeout(voiceParseTimer.current);
    voiceParseTimer.current = setTimeout(() => {
      voiceParseTimer.current = null;
      applyVoiceText(text);
    }, delayMs);
  }

  function applyVoiceText(text: string, forceReplace: boolean = false) {
    // Auto-detect if user named an existing target sub-category or shelf (e.g. "add word apple in fruits")
    const parsedCmd = parseVoiceCategoryCommand(text);
    if (parsedCmd.parentCategoryName) {
      const targetLower = parsedCmd.parentCategoryName.trim().toLowerCase();
      const allSubs = cats.flatMap((shelf) => childCategories(shelf.id));
      const matchedSub = allSubs.find((c) => c.name.toLowerCase() === targetLower);
      if (matchedSub && matchedSub.parentCategoryId) {
        setVoiceShelfId(matchedSub.parentCategoryId);
        setVoiceSubCatId(matchedSub.id);
      } else {
        const matchedShelf = cats.find((c) => c.name.toLowerCase() === targetLower);
        if (matchedShelf) {
          setVoiceShelfId(matchedShelf.id);
          setVoiceSubCatId(null); // straight into the category that was said
        }
      }
    }

    const incomingPlan = parseVoicePlan(text);
    const plan = forceReplace || !voicePlanAtMicStart.current
      ? incomingPlan
      : mergeVoicePlan(voicePlanAtMicStart.current, incomingPlan);
    const hasItems = plan.shelfCount + plan.subCount + plan.wordCount > 0;
    // Every voice result goes into the editable list, so any mishearing can be fixed before saving
    setVoicePlan(hasItems ? plan : null);

    // Simple (one-level) commands: take the clean names from the same parser, so
    // "create category the name of apple" -> "Apple" (no "the name of" leftovers)
    const named = plan.shelves.filter((s) => s.name);
    const implicit = plan.shelves.find((s) => s.name === null);
    let simpleType: "category" | "subcategory" | "word" | null = null;
    let simpleItems: string[] = [];
    if (!plan.nested) {
      if (named.length > 0) {
        simpleType = "category";
        simpleItems = named.map((s) => s.name as string);
      } else if (implicit && implicit.subs.length > 0) {
        simpleType = "subcategory";
        simpleItems = implicit.subs.map((s) => s.name);
      } else if (implicit && implicit.words.length > 0) {
        simpleType = "word";
        simpleItems = implicit.words.map((w) => w.name);
      }
    }

    if (simpleType) {
      const first = simpleItems[0];
      setVoiceName(first);
      setVoiceIcon(getCategoryIconForName(first));
      setVoiceColor(getCategoryColorForName(first));
      setVoiceImageUri(getPictogramUrl(first) || undefined);
      setVoiceItems(simpleItems);
      setVoiceSubItems([]);
      setVoiceTargetType(simpleType);
      return;
    }
    if (plan.nested && implicit) {
      // Tree without a spoken shelf: show the chooser for where it goes
      setVoiceTargetType(implicit.subs.length > 0 ? "subcategory" : "word");
      return;
    }

    const parsed = parseVoiceCategoryCommand(text);
    setVoiceName(parsed.cleanName);
    setVoiceIcon(parsed.icon);
    setVoiceColor(parsed.color);
    setVoiceImageUri(parsed.imageUri);
    setVoiceItems(parsed.items);
    setVoiceSubItems(parsed.subItems || []);
    if (parsed.intent === "words") {
      setVoiceTargetType("word");
    } else if (parsed.intent === "subcategory") {
      setVoiceTargetType("subcategory");
    } else {
      setVoiceTargetType("category");
    }
    // A tree without a spoken shelf goes into the selected shelf — show the shelf chooser
    if (plan.nested && plan.shelves.some((s) => s.name === null)) {
      setVoiceTargetType("subcategory");
    }
  }

  function stopVoiceCapture() {
    stopListening();
    setVoiceListening(false);
  }

  function toggleBulkVoice(target: "words" | "shelves" | "subcats") {
    if (bulkVoiceActive) {
      stopListening();
      setBulkVoiceActive(null);
      return;
    }
    setBulkVoiceActive(target);
    const recognitionLang = lang.startsWith("ur") ? "ur-PK" : lang.startsWith("ar") ? "ar-SA" : lang;
    startListening({
      lang: recognitionLang,
      accumulate: true,
      initialText: target === "words" ? bulkWordsText : undefined,
      onPartial: (text) => {
        handleBulkVoiceInput(text, target);
      },
      onFinal: (text) => {
        handleBulkVoiceInput(text, target);
      },
      onError: (message) => {
        setBulkVoiceActive(null);
        Alert.alert("Voice input", message);
      },
      onEnd: () => setBulkVoiceActive(null),
    });
  }

  function handleBulkVoiceInput(rawText: string, target: "words" | "shelves" | "subcats") {
    if (!rawText.trim()) return;
    const forceIntent = target === "words" ? "words" : target === "subcats" ? "subcategory" : "category";
    const parsed = parseVoiceCategoryCommand(rawText, { forceIntent });
    const items = parsed.items.length > 0 ? parsed.items : [parsed.cleanName];
    const formatted = items.join(", ");
    if (target === "words") {
      setBulkWordsText(formatted);
    } else if (target === "shelves") {
      if (parsed.subItems && parsed.subItems.length > 0) {
        setBulkShelvesText(`${parsed.cleanName}: ${parsed.subItems.join(", ")}`);
      } else {
        setBulkShelvesText(formatted);
      }
    } else if (target === "subcats") {
      setBulkSubCatsText(formatted);
    }
  }

  /** Spoken words -> tiles to insert (verbs expand into their 1st/2nd/3rd/4th forms). */
  function buildVoiceWordInserts(items: string[], plainEmoji: string, customImageFor?: (item: string) => string | undefined) {
    const toInsert: {
      label: string;
      phrase: string;
      color: string;
      emoji: string;
      imageUri?: string;
      size: TileSize;
      useTextToSpeech: boolean;
      verbForms?: CustomWord["verbForms"];
      verbFormTag?: "1st" | "s" | "2nd" | "3rd" | "4th";
    }[] = [];

    for (const item of items) {
      const cName = cleanVoiceSpeechName(item);
      if (!cName) continue;
      const customImg = customImageFor?.(item);
      const vForms = generateAllVerbForms(cName);
      if (vForms) {
        const form1 = capWord(vForms.base);
        const forms = [
          { label: form1, tag: "1st" as const },
          { label: capWord(sFormOf(vForms.base)), tag: "s" as const },
          { label: capWord(vForms.past), tag: "2nd" as const },
          { label: capWord(vForms.participle), tag: "3rd" as const },
          { label: capWord(vForms.continuous), tag: "4th" as const },
        ];
        for (const f of forms) {
          toInsert.push({
            label: f.label,
            phrase: f.label,
            color: voiceColor || PASTEL_PALETTE[0],
            emoji: vForms.emoji || "⚡",
            imageUri: customImg || getPictogramUrl(f.label) || getPictogramUrl(form1) || undefined,
            size: "md",
            useTextToSpeech: true,
            verbForms: vForms,
            verbFormTag: f.tag,
          });
        }
      } else {
        const cLabel = capWord(cName);
        toInsert.push({
          label: cLabel,
          phrase: cLabel,
          color: voiceColor || PASTEL_PALETTE[0],
          emoji: plainEmoji,
          imageUri: customImg || getPictogramUrl(cLabel) || undefined,
          size: "md",
          useTextToSpeech: true,
        });
      }
    }
    return toInsert;
  }

  /**
   * Create everything from one spoken sentence: shelves, their sub-categories and their words.
   * Existing shelves / sub-categories with the same name are reused instead of duplicated.
   */
  function saveVoicePlan(plan: VoicePlan): boolean {
    const sameName = (a: string, b: string) =>
      a.trim().toLowerCase() === b.trim().toLowerCase() ||
      (canonicalWordEn(a) || a).trim().toLowerCase() === (canonicalWordEn(b) || b).trim().toLowerCase();

    const findOrCreateShelf = (name: string, customImg?: string): CustomCategory => {
      const existing = topLevelCategories().find((c) => sameName(c.name, name));
      if (existing) {
        if (customImg) updateCategory(existing.id, { imageUri: customImg });
        return existing;
      }
      return createBlankCategory({
        name,
        icon: getCategoryIconForName(name),
        color: getCategoryColorForName(name),
        imageUri: customImg || voiceAutoImage(name),
      });
    };
    const findOrCreateSub = (shelf: CustomCategory, name: string, customImg?: string): CustomCategory => {
      const existing = childCategories(shelf.id).find((c) => sameName(c.name, name));
      if (existing) {
        if (customImg) updateCategory(existing.id, { imageUri: customImg });
        return existing;
      }
      return createBlankCategory({
        name,
        parentCategoryId: shelf.id,
        icon: getCategoryIconForName(name),
        color: shelf.color || "#235E50",
        imageUri: customImg || voiceAutoImage(name),
      });
    };

    let firstShelf: CustomCategory | null = null;
    let firstSub: CustomCategory | null = null;
    const touchedCats: string[] = [];

    /** Spoken/edited words -> tiles, each with its own picked picture (or the auto one). */
    const insertsFor = (words: { id: string; name: string }[]) => {
      const named = words.filter((w) => w.name.trim());
      const byName = new Map(named.map((w) => [w.name, w.id]));
      return buildVoiceWordInserts(named.map((w) => w.name), "🔹", (name) => {
        const id = byName.get(name);
        return (id && voicePlanImages[id]) || (getPictogramUrl(name) ? undefined : voiceAutoImage(name));
      });
    };

    // A shelf named in the list but left empty can't be created
    if (plan.shelves.some((s) => s.name !== null && !s.name.trim() && (s.subs.length > 0 || s.words.length > 0))) {
      Alert.alert("Shelf name missing", "Please type a name for every shelf, or remove the empty row.");
      return false;
    }

    for (const node of plan.shelves) {
      if (node.name !== null && !node.name.trim()) continue;
      const shelf = node.name ? findOrCreateShelf(capWord(node.name.trim()), voicePlanImages[node.id]) : voiceTargetShelf || currentShelf;
      if (!shelf) {
        Alert.alert("Parent Shelf Required", "Please say a shelf name (\"category ...\") or select a shelf first.");
        return false;
      }
      if (!firstShelf) firstShelf = shelf;

      for (const subNode of node.subs) {
        if (!subNode.name.trim()) continue;
        const subName = capWord(subNode.name.trim());
        // No shelf was said ("fruits mein apple banana"): use an existing sub-category of that name
        // on any shelf, or — if the name is a shelf ("food mein ...") — put the words in that shelf.
        if (!node.name && !childCategories(shelf.id).some((c) => sameName(c.name, subName))) {
          const elsewhere = topLevelCategories()
            .flatMap((sh) => childCategories(sh.id))
            .find((c) => sameName(c.name, subName));
          const shelfNamed = elsewhere ? undefined : topLevelCategories().find((c) => sameName(c.name, subName));
          // a category that was named gets the words itself (no "General" sub-category is made)
          const target = elsewhere || shelfNamed;
          if (target) {
            if (!firstShelf || firstShelf.id === shelf.id) firstShelf = (target.parentCategoryId ? getCategory(target.parentCategoryId) : target) ?? firstShelf;
            if (!firstSub && target.parentCategoryId) firstSub = target;
            const inserts = insertsFor(subNode.words);
            if (inserts.length > 0) addWordsBulk(target.id, inserts);
            touchedCats.push(target.id);
            continue;
          }
        }
        const sub = findOrCreateSub(shelf, subName, voicePlanImages[subNode.id]);
        if (!firstSub) firstSub = sub;
        const inserts = insertsFor(subNode.words);
        if (inserts.length > 0) addWordsBulk(sub.id, inserts);
        touchedCats.push(sub.id);
      }

      // Words spoken straight after a shelf: add directly to shelf if no subcategories exist, or to target subcategory
      if (node.words.some((w) => w.name.trim())) {
        const targetSub =
          !node.name && voiceSubCatId && getCategory(voiceSubCatId)?.parentCategoryId === shelf.id
            ? getCategory(voiceSubCatId)
            : undefined;

        // no sub-category chosen: straight into the category (never its first sub-category)
        const destCat = targetSub || shelf;
        if (!firstSub && targetSub) firstSub = targetSub;
        let inserts = insertsFor(node.words);
        if (voiceWordSortMode === "alphabetical") {
          inserts = [...inserts].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
        }
        if (inserts.length > 0) {
          addWordsBulk(destCat.id, inserts);
          if (voiceWordSortMode) {
            setCategoryWordOrder(destCat.id, voiceWordSortMode);
          }
        }
        touchedCats.push(destCat.id);
      }
    }

    void fillMissingPictures(touchedCats).then((n) => {
      if (n > 0) refresh();
    });
    if (firstShelf) setSelectedShelfId(firstShelf.id);
    setSelectedSubCatId(firstSub && firstSub.parentCategoryId === firstShelf?.id ? firstSub.id : null);
    return true;
  }

  function handleSaveVoice() {
    stopVoiceCapture();
    // The editable list is the source of truth whenever voice produced one
    if (voicePlan) {
      if (!saveVoicePlan(voicePlan)) return;
      setVoiceOpen(false);
      refresh();
      return;
    }
    const fallback = voiceName.trim() || cleanVoiceSpeechName(voiceRawTranscript) || "New Category";
    const finalItems = voiceItems.length > 0 ? voiceItems : [fallback];

    if (voiceTargetType === "category") {
      if (finalItems.length === 1 && voiceSubItems.length === 0) {
        const singleName = capWord(finalItems[0]);
        const created = createBlankCategory({
          name: singleName,
          icon: voiceIcon || getCategoryIconForName(singleName),
          color: voiceColor || getCategoryColorForName(singleName),
          imageUri: voiceImageUri || getPictogramUrl(singleName) || undefined,
        });
        setSelectedShelfId(created.id);
        setSelectedSubCatId(null);
      } else {
        // Bulk categories creation or Category + Subcategories
        const createdList = createBlankCategoriesBulk(
          finalItems.map((n) => {
            const clean = capWord(n);
            return {
              name: clean,
              icon: getCategoryIconForName(clean),
              color: getCategoryColorForName(clean),
              imageUri: getPictogramUrl(clean) || undefined,
            };
          })
        );
        // If hierarchical sub-items were provided:
        if (createdList.length > 0 && voiceSubItems.length > 0) {
          const parentCat = createdList[0];
          createBlankCategoriesBulk(
            voiceSubItems.map((s) => {
              const cleanSub = capWord(s);
              return {
                name: cleanSub,
                parentCategoryId: parentCat.id,
                icon: getCategoryIconForName(cleanSub),
                color: parentCat.color,
                imageUri: getPictogramUrl(cleanSub) || undefined,
              };
            })
          );
        }
        if (createdList.length > 0) {
          setSelectedShelfId(createdList[0].id);
          setSelectedSubCatId(null);
        }
      }
    } else if (voiceTargetType === "subcategory") {
      const targetShelf = voiceTargetShelf || currentShelf;
      if (!targetShelf) {
        Alert.alert("Parent Shelf Required", "Please select a parent shelf for sub-categories.");
        return;
      }
      if (finalItems.length === 1) {
        const singleName = capWord(finalItems[0]);
        const created = createBlankCategory({
          name: singleName,
          parentCategoryId: targetShelf.id,
          icon: voiceIcon || getCategoryIconForName(singleName),
          color: voiceColor || targetShelf.color || "#235E50",
          imageUri: voiceImageUri || getPictogramUrl(singleName) || undefined,
        });
        setSelectedShelfId(targetShelf.id);
        setSelectedSubCatId(created.id);
      } else {
        const createdList = createBlankCategoriesBulk(
          finalItems.map((n) => {
            const clean = capWord(n);
            return {
              name: clean,
              parentCategoryId: targetShelf.id,
              icon: getCategoryIconForName(clean),
              color: targetShelf.color || "#235E50",
              imageUri: getPictogramUrl(clean) || undefined,
            };
          })
        );
        if (createdList.length > 0) {
          setSelectedShelfId(targetShelf.id);
          setSelectedSubCatId(createdList[0].id);
        }
      }
    } else if (voiceTargetType === "word") {
      let targetCat: CustomCategory | undefined = undefined;
      if (voiceSubCatId) {
        targetCat = getCategory(voiceSubCatId);
      }
      if (!targetCat) {
        // no sub-category chosen: straight into the category
        targetCat = voiceTargetShelf || currentShelf || undefined;
      }
      if (!targetCat) {
        Alert.alert("Category Required", "Please select or create a category first.");
        return;
      }

      let toInsert = buildVoiceWordInserts(finalItems, voiceIcon || "🔹");
      if (voiceWordSortMode === "alphabetical") {
        toInsert = [...toInsert].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
      }
      if (toInsert.length > 0) {
        addWordsBulk(targetCat.id, toInsert);
        if (voiceWordSortMode) {
          setCategoryWordOrder(targetCat.id, voiceWordSortMode);
        }
        if (targetCat.parentCategoryId) {
          setSelectedShelfId(targetCat.parentCategoryId);
          setSelectedSubCatId(targetCat.id);
        } else {
          setSelectedShelfId(targetCat.id);
          setSelectedSubCatId(null);
        }
      }
    }

    setVoiceOpen(false);
    refresh();
  }

  function toggleShelfHidden(cat: CustomCategory) {
    setCategoryHidden(cat.id, !cat.hidden);
    refresh();
  }

  function toggleSubCatHidden(sc: CustomCategory) {
    setCategoryHidden(sc.id, !sc.hidden);
    refresh();
  }

  function toggleWordHidden(wordId: string, hidden: boolean) {
    if (!activeCategory) return;
    setWordHidden(activeCategory.id, wordId, hidden);
    refresh();
  }

  function getWordSymbol(label: string, emoji?: string) {
    const l = label.toLowerCase();
    if (l === "i want" || l === "more") return { symbol: "+", bg: "#E2EFE9", color: "#1F594A" };
    if (l === "help") return { symbol: "?", bg: "#E0EEF7", color: "#2A648C" };
    if (l === "no") return { symbol: "—", bg: "#FCEBEB", color: "#B83A3A" };
    if (l === "yes") return { symbol: "✓", bg: "#E2EFE9", color: "#1F594A" };
    if (l === "all done") return { symbol: "⭐", bg: "#FDF6E2", color: "#B88714" };
    return { symbol: emoji || "+", bg: "#F4EEE4", color: "#544E43" };
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={["top"]}>
        {/* Top Header - Fully Responsive */}
        <View style={[styles.header, !isWide && styles.headerMobile, isRtl && { flexDirection: "row-reverse" }]}>
          <View style={[styles.headerLeft, !isWide && styles.headerLeftMobile, isRtl && { flexDirection: "row-reverse" }]}>
            <Pressable
              onPress={onBack}
              style={styles.backBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Back"
            >
              <Ionicons name={isRtl ? "arrow-forward" : "arrow-back"} size={20} color="#1A3830" />
            </Pressable>

            <View style={{ flex: 1 }}>
              <Text style={[styles.superBadge, isRtl && { textAlign: "right" }]}>{t("caregiverSpaceBadge", lang)}</Text>
              <Text style={[styles.mainTitle, !isWide && styles.mainTitleMobile, isRtl && { textAlign: "right" }]} numberOfLines={isWide ? undefined : 1}>{t("shapeVocabTitle", lang)}</Text>
              {isWide && (
                <Text style={[styles.mainSubtitle, isRtl && { textAlign: "right" }]}>{t("shapeVocabDesc", lang)}</Text>
              )}
            </View>
          </View>

          <View style={[styles.headerActionsRow, !isWide && styles.headerActionsRowMobile, isRtl && { flexDirection: "row-reverse" }]}>
            <LangBadge />
          </View>
        </View>

        {/* Responsive Layout: Desktop/Tablet side-by-side vs Mobile stacked */}
        {!ready ? (
          // never a made-up shelf while the real ones load
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <ActivityIndicator size="large" color="#235E50" />
          </View>
        ) : isWide ? (
          /* WIDE DESKTOP/TABLET LAYOUT */
          <View style={[styles.mainLayoutWide, isRtl && { flexDirection: "row-reverse" }]}>
            {/* Left Column: Shelves */}
            <View style={[styles.sidebarCard, compactTable && { width: 295, padding: 12 }]}>
              <View style={styles.sidebarHeader}>
                <Text style={[styles.sidebarTitle, isRtl && { textAlign: "right" }]}>{t("shelvesHeader", lang)}</Text>
                <Text style={[styles.sidebarSub, isRtl && { textAlign: "right" }]}>{t("shelvesSub", lang)}</Text>
              </View>

              {/* Search Categories & Sub-categories */}
              <View style={styles.shelfSearchWrap}>
                <Ionicons name="search" size={15} color="#8A9590" />
                <TextInput
                  value={shelfSearch}
                  onChangeText={setShelfSearch}
                  placeholder={lang === "ar-SA" ? "ابحث في الفئات..." : lang === "ur-PK" ? "کیٹیگری تلاش کریں..." : "Search categories & sub-categories..."}
                  placeholderTextColor="#8A9590"
                  style={styles.shelfSearchInput}
                />
                {shelfSearch ? (
                  <Pressable onPress={() => setShelfSearch("")} hitSlop={6}>
                    <Ionicons name="close-circle" size={16} color="#8A9590" />
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                style={styles.shelfListScroll}
                contentContainerStyle={styles.shelfList}
                showsVerticalScrollIndicator={false}
              >
                {shelfSearchResults.shelves.length === 0 ? (
                  <View style={{ paddingVertical: 20, alignItems: "center" }}>
                    <Text style={{ fontSize: 12.5, color: "#7C8A84", fontWeight: "600" }}>
                      No matching categories or sub-categories
                    </Text>
                  </View>
                ) : (
                shelfSearchResults.shelves.map(({ cat, matchedSubs }) => {
                  const isActive = currentShelf?.id === cat.id;
                  const subsToRender = shelfSearchResults.isSearching
                    ? (matchedSubs.length > 0 ? matchedSubs : isActive ? subCats : [])
                    : subCats;
                  const showSubs = shelfSearchResults.isSearching ? subsToRender.length > 0 : isActive;
                  return (
                    <View key={cat.id}>
                      <Pressable
                        onPress={() => {
                          setSelectedShelfId(cat.id);
                          const subs = childCategories(cat.id);
                          setSelectedSubCatId(subs.length > 0 ? subs[0].id : null);
                        }}
                        style={[
                          styles.shelfRow,
                          isActive && !selectedSubCatId && styles.shelfRowActive,
                          cat.hidden && styles.shelfRowHidden,
                        ]}
                      >
                        <View style={styles.shelfRowLeft}>
                          <View
                            style={[
                              styles.shelfDot,
                              { backgroundColor: cat.color || "#4A7FE6" },
                            ]}
                          />
                          {categoryPictureFor(cat).uri ? (
                            <SmartImage
                              source={{ uri: categoryPictureFor(cat).uri }}
                              style={{ width: 30, height: 30, borderRadius: 6, marginRight: 6, resizeMode: "contain", backgroundColor: "#FFFFFF" }}
                            />
                          ) : (
                            <Text style={styles.shelfIcon}>{cat.icon || "📁"}</Text>
                          )}
                          <Text
                            style={[
                              styles.shelfName,
                              isActive && !selectedSubCatId && styles.shelfNameActive,
                              cat.hidden && styles.textHiddenDim,
                            ]}
                            numberOfLines={1}
                          >
                            {wordLabel(cat.name, lang) || cat.name}
                          </Text>
                          {cat.hidden && (
                            <Text style={styles.hiddenTag}>(Hidden)</Text>
                          )}
                        </View>

                        <View style={styles.rowActions}>
                          {/* Pencil Edit Button */}
                          <Pressable
                            onPress={() => openEditCategory(cat)}
                            style={styles.shelfActionBtn}
                            hitSlop={6}
                            accessibilityLabel={`Edit ${cat.name}`}
                          >
                            <Ionicons name="pencil" size={19} color="#235E50" />
                          </Pressable>

                          {/* Eye Show/Hide Toggle */}
                          <Pressable
                            onPress={() => toggleShelfHidden(cat)}
                            style={styles.shelfActionBtn}
                            hitSlop={6}
                            accessibilityLabel={cat.hidden ? "Show to child" : "Hide from child"}
                          >
                            <Ionicons
                              name={cat.hidden ? "eye-off" : "eye-outline"}
                              size={20}
                              color={cat.hidden ? "#B8AFA2" : "#235E50"}
                            />
                          </Pressable>

                          {/* Working Delete Button */}
                          <Pressable
                            onPress={() =>
                              setDeleteTarget({
                                type: "shelf",
                                id: cat.id,
                                name: cat.name,
                              })
                            }
                            style={styles.shelfActionBtn}
                            hitSlop={6}
                            accessibilityLabel={`Delete ${cat.name}`}
                          >
                            <Ionicons name="trash-outline" size={20} color="#A39D90" />
                          </Pressable>
                        </View>
                      </Pressable>

                      {/* Nested Sub-Categories under active or search-matched shelf in sidebar */}
                      {showSubs && (
                        <View style={styles.sidebarSubCatList}>
                          {subsToRender.map((sc) => {
                            const isSubActive = selectedSubCatId === sc.id;
                            const subLetter = verbFolderLetter(sc);
                            const subPicUri = !subLetter ? categoryPictureFor(sc).uri : undefined;
                            return (
                              <Pressable
                                key={sc.id}
                                onPress={() => {
                                  setSelectedShelfId(cat.id);
                                  setSelectedSubCatId(sc.id);
                                }}
                                style={[
                                  styles.sidebarSubCatRow,
                                  isSubActive && styles.sidebarSubCatRowActive,
                                  sc.hidden && styles.shelfRowHidden,
                                ]}
                              >
                                <View style={styles.sidebarSubCatLeft}>
                                  <Text style={[styles.sidebarSubCatIndent, sc.parentCategoryId !== currentShelf?.id && { marginLeft: 16 }]}>↳</Text>
                                  {subPicUri ? (
                                    <SmartImage
                                      source={{ uri: subPicUri }}
                                      style={{ width: 24, height: 24, borderRadius: 5, marginRight: 6, resizeMode: "contain", backgroundColor: "#FFFFFF" }}
                                    />
                                  ) : (
                                    <Text style={[styles.sidebarSubCatIcon, subLetter ? { fontWeight: "900", color: "#235E50" } : null]}>{subLetter ?? (sc.icon || "📁")}</Text>
                                  )}
                                  <Text
                                    style={[
                                      styles.sidebarSubCatName,
                                      isSubActive && styles.sidebarSubCatNameActive,
                                      sc.hidden && styles.textHiddenDim,
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {wordLabel(sc.name, lang) || sc.name}
                                  </Text>
                                  <Text style={styles.sidebarSubCatCount}>({sc.words.length})</Text>
                                </View>

                                <View style={styles.rowActions}>
                                  {/* Pencil Edit Button */}
                                  <Pressable
                                    onPress={() => openEditCategory(sc)}
                                    style={styles.shelfActionBtn}
                                    hitSlop={4}
                                    accessibilityLabel={`Edit ${sc.name}`}
                                  >
                                    <Ionicons name="pencil" size={17} color="#235E50" />
                                  </Pressable>

                                  <Pressable
                                    onPress={() => toggleSubCatHidden(sc)}
                                    style={styles.shelfActionBtn}
                                    hitSlop={4}
                                  >
                                    <Ionicons
                                      name={sc.hidden ? "eye-off" : "eye-outline"}
                                      size={18}
                                      color={sc.hidden ? "#B8AFA2" : "#235E50"}
                                    />
                                  </Pressable>
                                  <Pressable
                                    onPress={() =>
                                      setDeleteTarget({
                                        type: "shelf",
                                        id: sc.id,
                                        name: sc.name,
                                      })
                                    }
                                    style={styles.shelfActionBtn}
                                    hitSlop={4}
                                  >
                                    <Ionicons name="trash-outline" size={18} color="#A39D90" />
                                  </Pressable>
                                </View>
                              </Pressable>
                            );
                          })}

                          {isActive && (
                            <Pressable
                              onPress={() => {
                                setSubCatName("");
                                setSubCatOpen(true);
                              }}
                              style={styles.sidebarAddSubCatRow}
                            >
                              <Ionicons name="add" size={17} color="#235E50" />
                              <Text style={styles.sidebarAddSubCatText}>{t("addSubCategorySidebar", lang)}</Text>
                            </Pressable>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })
                )}
              </ScrollView>

              <Pressable
                onPress={() => {
                  setNewShelfName("");
                  setNewShelfImageUri(undefined);
                  setBulkShelvesImages({});
                  setNewShelfOpen(true);
                }}
                style={styles.newShelfBtn}
              >
                <Ionicons name="add" size={16} color="#1A3830" />
                <Text style={styles.newShelfBtnText}>{t("newShelfBtn", lang)}</Text>
              </Pressable>
            </View>

            {/* Right Column: Words Table for Selected Shelf / Sub-Category */}
            <View style={styles.contentCard}>
              <View style={[styles.tableHeaderSection, isRtl && { flexDirection: "column" }]}>
                {/* Row 1: Title + Subtitle (Left) and Add Words Button (Right) */}
                <View style={[styles.tableHeaderTopRow, isRtl && { flexDirection: "row-reverse" }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Pressable onPress={() => setSelectedSubCatId(null)}>
                        <Text style={[styles.selectedShelfTitle, selectedSubCatId ? { color: "#235E50" } : null]}>
                          {currentShelf ? (wordLabel(currentShelf.name, lang) || currentShelf.name) : t("shelvesHeader", lang)}
                        </Text>
                      </Pressable>
                      {selectedSubCatId && (
                        <>
                          <Ionicons name="chevron-forward" size={16} color="#8A9590" />
                          <Text style={styles.selectedShelfTitle}>
                            {(activeCategory ? wordLabel(activeCategory.name, lang) : "") || activeCategory?.name || ""}
                          </Text>
                        </>
                      )}
                      <Pressable
                        onPress={() => activeCategory && openEditCategory(activeCategory)}
                        style={styles.editCategoryTopPill}
                        accessibilityLabel="Edit category settings"
                      >
                        <Ionicons name="pencil" size={12} color="#235E50" />
                        <Text style={styles.editCategoryTopPillText}>
                          {selectedSubCatId ? t("editSubCatPill", lang) : t("editShelfPill", lang)}
                        </Text>
                      </Pressable>
                    </View>
                    <Text style={styles.selectedShelfMeta} numberOfLines={1} ellipsizeMode="tail">
                      {selectedSubCatId
                        ? t("wordsInSubCatMeta", lang).replace("{count}", String(displayWords.length)).replace("{name}", (activeCategory ? wordLabel(activeCategory.name, lang) : "") || activeCategory?.name || "")
                        : subCats.length > 0
                        ? t("wordsInShelfAllMeta", lang).replace("{count}", String(displayWords.length)).replace("{name}", (currentShelf ? wordLabel(currentShelf.name, lang) : "") || currentShelf?.name || "")
                        : t("wordsOnDeviceMeta", lang).replace("{count}", String(displayWords.length))}
                      {activeCategory?.hidden ? " · (Hidden from child)" : ""}
                    </Text>
                  </View>

                  <Pressable
                    onPress={openAddWordUnified}
                    style={styles.addWordSearchBtn}
                    accessibilityLabel="Add words to category"
                  >
                    <Ionicons name="add" size={17} color="#FFFFFF" />
                    <Ionicons name="mic" size={14} color="#FFFFFF" />
                    <Text style={styles.addWordSearchBtnText}>Add words</Text>
                  </Pressable>
                </View>

                {/* Row 2: Search Bar (Flexible Left) and Sort Toggles (Right) */}
                <View style={[styles.tableHeaderSubRow, isRtl && { flexDirection: "row-reverse" }]}>
                  <View style={[styles.searchBarWrap, { flex: 1, minWidth: 120 }]}>
                    <Ionicons name="search" size={16} color="#8A9590" />
                    <TextInput
                      value={wordSearch}
                      onChangeText={setWordSearch}
                      placeholder={t("findAWordPlaceholder", lang)}
                      placeholderTextColor="#8A9590"
                      style={styles.searchInput}
                    />
                    {wordSearch ? (
                      <Pressable onPress={() => setWordSearch("")} hitSlop={6}>
                        <Ionicons name="close-circle" size={16} color="#8A9590" />
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={styles.sortToggleRow}>
                    <Pressable
                      onPress={() => handleToggleWordOrder("alphabetical")}
                      style={[styles.sortBtn, wordSortMode === "alphabetical" && styles.sortBtnActive]}
                    >
                      <Ionicons name="text" size={12} color={wordSortMode === "alphabetical" ? "#FFFFFF" : "#235E50"} />
                      <Text style={[styles.sortBtnText, wordSortMode === "alphabetical" && styles.sortBtnTextActive]}>
                        A-Z
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleToggleWordOrder("as-spoken")}
                      style={[styles.sortBtn, wordSortMode === "as-spoken" && styles.sortBtnActive]}
                    >
                      <Ionicons name="mic-outline" size={12} color={wordSortMode === "as-spoken" ? "#FFFFFF" : "#235E50"} />
                      <Text style={[styles.sortBtnText, wordSortMode === "as-spoken" && styles.sortBtnTextActive]}>
                        As Spoken
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              <View style={[styles.tableHead, isRtl && { flexDirection: "row-reverse" }]}>
                <Text style={[styles.colHead, styles.colHeadWord, { textAlign: isRtl ? "right" : "left" }]}>
                  {t("colWord", lang)}
                </Text>
                {/* Hidden for now — uncomment to restore USE COUNT & LAST USED columns
                <Text style={[styles.colHead, styles.colHeadCount, { textAlign: "center" }]} numberOfLines={1}>
                  {t("colUseCount", lang)}
                </Text>
                {!compactTable && (
                  <Text style={[styles.colHead, styles.colHeadDate, { textAlign: "center" }]} numberOfLines={1}>
                    {t("colLastUsed", lang)}
                  </Text>
                )}
                */}
                <Text style={[styles.colHead, styles.colHeadAction, { textAlign: isRtl ? "left" : "right" }]}>
                  {t("colActions", lang)}
                </Text>
              </View>

              <ScrollView
                style={styles.tableBodyScroll}
                contentContainerStyle={styles.tableBody}
                showsVerticalScrollIndicator={false}
              >
                {displayWords.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <Text style={styles.emptyIcon}>📝</Text>
                    <Text style={styles.emptyTitle}>{t("noWordsInShelfTitle", lang)}</Text>
                    <Text style={styles.emptySub}>{t("noWordsInShelfSub", lang).replace("{name}", (activeCategory ? wordLabel(activeCategory.name, lang) : "") || activeCategory?.name || "")}</Text>
                    <Pressable
                      onPress={openAddWordUnified}
                      style={[styles.actionPillBtn, { marginTop: 14 }]}
                    >
                      <Ionicons name="add" size={16} color="#FFFFFF" />
                      <Ionicons name="mic" size={14} color="#FFFFFF" />
                      <Text style={styles.actionPillBtnText}>Add words</Text>
                    </Pressable>
                  </View>
                ) : (
                  displayWords.map((w) => {
                    const sym = getWordSymbol(w.label, w.emoji);
                    const wordPicUri = resolveBoardWordPictureUri(w, activeCategory || currentShelf);
                    const wordGlyph = !wordPicUri ? resolveBoardWordGlyph(w) : null;
                    return (
                      <View
                        key={w.id}
                        style={[styles.tableRow, w.hidden && styles.wordRowHidden]}
                      >
                        <View style={[styles.colCell, styles.colHeadWord, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
                          <Pressable
                            onPress={() => {
                              setImagePickerTarget({
                                type: "tableWord",
                                wordId: w.id,
                                label: w.label,
                                currentUri: wordPicUri,
                              });
                            }}
                            style={[styles.wordBadgeIcon, { backgroundColor: wordPicUri || wordGlyph ? "#FFFFFF" : sym.bg, overflow: "hidden", borderWidth: wordGlyph ? 1 : 0, borderColor: "#E2E8F0" }]}
                            accessibilityLabel={`Change picture for ${w.label}`}
                            hitSlop={4}
                          >
                            {wordPicUri ? (
                              <SmartImage
                                source={{ uri: wordPicUri }}
                                style={{ width: 44, height: 44, borderRadius: 8, resizeMode: "contain" }}
                              />
                            ) : wordGlyph ? (
                              <Text style={{ fontSize: wordGlyph.text.length >= 3 ? 15 : wordGlyph.text.length === 2 ? 19 : 24, fontWeight: "900", color: wordGlyph.color }}>
                                {wordGlyph.text}
                              </Text>
                            ) : (
                              <Text style={[styles.wordBadgeIconText, { color: sym.color }]}>
                                {sym.symbol}
                              </Text>
                            )}
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              playWord(
                                {
                                  label: wordLabel(w.phrase || w.label, lang),
                                  audioUri: w.audioUri,
                                  useTextToSpeech: w.useTextToSpeech,
                                },
                                lang,
                                settings.speechRate
                              );
                            }}
                            style={{ flex: 1, paddingRight: 20 }}
                          >
                            <Text
                              style={[
                                styles.wordLabelText,
                                { textAlign: "left" },
                                w.hidden && styles.textHiddenDim,
                              ]}
                              numberOfLines={1}
                            >
                              {wordLabel(w.label, lang) || w.label}
                            </Text>
                            {w.hidden && (
                              <Text style={[styles.wordHiddenNote, isRtl && { textAlign: "right" }]}>{t("hiddenFromChildNote", lang)}</Text>
                            )}
                          </Pressable>
                        </View>

                        {/* Hidden for now — uncomment to restore USE COUNT & LAST USED cells
                        <View style={[styles.colCell, styles.colHeadCount]}>
                          <View style={styles.useCountPill}>
                            <Text style={styles.useCountPillText} numberOfLines={1}>
                              {t("timesUsed", lang).replace("{count}", String(w.useCount || 0))}
                            </Text>
                          </View>
                        </View>

                        {!compactTable && (
                          <View style={[styles.colCell, styles.colHeadDate]}>
                            <Text style={styles.lastUsedDateText} numberOfLines={1}>
                              {formatLastUsed(w.lastUsedAt)}
                            </Text>
                          </View>
                        )}
                        */}

                        <View style={[styles.colCell, styles.colHeadAction, styles.actionsCell]}>
                          {/* Edit Word Button */}
                          <Pressable
                            onPress={() => setEditorWord(w)}
                            style={styles.rowActionBtn}
                            hitSlop={6}
                            accessibilityLabel={`Edit ${w.label}`}
                          >
                            <Ionicons name="pencil-outline" size={22} color="#235E50" />
                          </Pressable>

                          {/* Eye Show/Hide Toggle */}
                          <Pressable
                            onPress={() => toggleWordHidden(w.id, !w.hidden)}
                            style={styles.rowActionBtn}
                            hitSlop={6}
                            accessibilityLabel={w.hidden ? "Show word" : "Hide word"}
                          >
                            <Ionicons
                              name={w.hidden ? "eye-off" : "eye-outline"}
                              size={22}
                              color={w.hidden ? "#B8AFA2" : "#235E50"}
                            />
                          </Pressable>

                          {/* Working Delete Button */}
                          <Pressable
                            onPress={() =>
                              setDeleteTarget({
                                type: "word",
                                id: w.id,
                                name: w.label,
                              })
                            }
                            style={styles.rowActionBtn}
                            hitSlop={6}
                            accessibilityLabel={`Delete ${w.label}`}
                          >
                            <Ionicons name="trash-outline" size={22} color="#A39D90" />
                          </Pressable>
                        </View>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        ) : (
          /* MOBILE OPTIMIZED LAYOUT (Zero cut-off, responsive shelves bar & clean card) */
          <ScrollView
            style={styles.mobileContainer}
            contentContainerStyle={styles.mobileContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Shelves Horizontal Scroll Selector */}
            <View style={styles.mobileShelvesCard}>
              <View style={styles.mobileShelvesHeader}>
                <Text style={styles.mobileShelvesTitle}>Shelves</Text>
                <Pressable
                  onPress={() => {
                    setNewShelfName("");
                    setNewShelfImageUri(undefined);
                    setBulkShelvesImages({});
                    setNewShelfOpen(true);
                  }}
                  style={styles.mobileNewShelfSmallBtn}
                >
                  <Ionicons name="add" size={14} color="#1A3830" />
                  <Text style={styles.mobileNewShelfSmallText}>New shelf</Text>
                </Pressable>
              </View>

              {/* Mobile Search Categories & Sub-categories */}
              <View style={[styles.shelfSearchWrap, { marginBottom: 8 }]}>
                <Ionicons name="search" size={15} color="#8A9590" />
                <TextInput
                  value={shelfSearch}
                  onChangeText={setShelfSearch}
                  placeholder={lang === "ar-SA" ? "ابحث في الفئات..." : lang === "ur-PK" ? "کیٹیگری تلاش کریں..." : "Search categories & sub-categories..."}
                  placeholderTextColor="#8A9590"
                  style={styles.shelfSearchInput}
                />
                {shelfSearch ? (
                  <Pressable onPress={() => setShelfSearch("")} hitSlop={6}>
                    <Ionicons name="close-circle" size={16} color="#8A9590" />
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.mobileShelvesRow}
              >
                {shelfSearchResults.shelves.map(({ cat }) => {
                  const isActive = currentShelf?.id === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      onPress={() => {
                        setSelectedShelfId(cat.id);
                        const subs = childCategories(cat.id);
                        setSelectedSubCatId(subs.length > 0 ? subs[0].id : null);
                      }}
                      style={[
                        styles.mobileShelfPill,
                        isActive && styles.mobileShelfPillActive,
                        cat.hidden && styles.shelfRowHidden,
                      ]}
                    >
                      <View
                        style={[
                          styles.shelfDot,
                          { backgroundColor: cat.color || "#4A7FE6" },
                        ]}
                      />
                      {categoryPictureFor(cat).uri ? (
                        <SmartImage
                          source={{ uri: categoryPictureFor(cat).uri }}
                          style={{ width: 22, height: 22, borderRadius: 5, marginRight: 4, resizeMode: "contain", backgroundColor: "#FFFFFF" }}
                        />
                      ) : (
                        <Text style={styles.shelfIcon}>{cat.icon || "📁"}</Text>
                      )}
                      <Text
                        style={[
                          styles.mobileShelfPillText,
                          isActive && styles.mobileShelfPillTextActive,
                          cat.hidden && styles.textHiddenDim,
                        ]}
                      >
                        {wordLabel(cat.name, lang) || cat.name}
                      </Text>

                    </Pressable>
                  );
                })}
              </ScrollView>

              {shelfSearchResults.isSearching && shelfSearchResults.flatMatchedSubs.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.mobileShelvesRow, { marginTop: 6 }]}
                >
                  {shelfSearchResults.flatMatchedSubs.map(({ shelf, sub }) => {
                    const isSubActive = selectedSubCatId === sub.id;
                    const subPicUri = !verbFolderLetter(sub) ? categoryPictureFor(sub).uri : undefined;
                    return (
                      <Pressable
                        key={sub.id}
                        onPress={() => {
                          setSelectedShelfId(shelf.id);
                          setSelectedSubCatId(sub.id);
                        }}
                        style={[
                          styles.subCatTabPill,
                          isSubActive && styles.subCatTabPillActive,
                        ]}
                      >
                        {subPicUri ? (
                          <SmartImage
                            source={{ uri: subPicUri }}
                            style={{ width: 18, height: 18, borderRadius: 4, resizeMode: "contain", backgroundColor: "#FFFFFF" }}
                          />
                        ) : (
                          <Text style={styles.subCatTabIcon}>{verbFolderLetter(sub) ?? (sub.icon || "📁")}</Text>
                        )}
                        <Text style={[styles.subCatTabPillText, isSubActive && styles.subCatTabPillTextActive]}>
                          {wordLabel(sub.name, lang) || sub.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            {/* Selected Shelf Words Card */}
            <View style={styles.mobileTableCard}>
              <View style={styles.mobileTableHeader}>
                <View>
                  <Text style={[styles.selectedShelfTitle, isRtl && { textAlign: "right" }]}>
                    {selectedSubCatId
                      ? `${currentShelf ? (wordLabel(currentShelf.name, lang) || currentShelf.name) : t("shelvesHeader", lang)} › ${(activeCategory ? wordLabel(activeCategory.name, lang) : "") || activeCategory?.name || ""}`
                      : (currentShelf ? wordLabel(currentShelf.name, lang) : t("shelvesHeader", lang))}
                  </Text>
                  <Text style={[styles.selectedShelfMeta, isRtl && { textAlign: "right" }]}>
                    {selectedSubCatId
                      ? t("wordsInSubCatMeta", lang).replace("{count}", String(displayWords.length)).replace("{name}", (activeCategory ? wordLabel(activeCategory.name, lang) : "") || activeCategory?.name || "")
                      : t("wordsOnDeviceMeta", lang).replace("{count}", String(displayWords.length))}
                    {activeCategory?.hidden ? t("hiddenShelfNote", lang) : ""}
                  </Text>
                </View>

                <View style={{ flexDirection: isRtl ? "row-reverse" : "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <Pressable
                    onPress={() => activeCategory && openEditCategory(activeCategory)}
                    style={styles.mobileEditCategoryBtn}
                    accessibilityLabel="Edit category"
                  >
                    <Ionicons name="pencil" size={15} color="#1A3830" />
                    <Text style={styles.mobileEditCategoryBtnText}>{selectedSubCatId ? t("editSubCatPill", lang) : t("editShelfPill", lang)}</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setSubCatName("");
                      setSubCatOpen(true);
                    }}
                    style={styles.mobileAddSubBtn}
                  >
                    <Ionicons name="add" size={16} color="#1A3830" />
                    <Text style={styles.mobileAddSubBtnText}>{t("addSubCategorySidebar", lang)}</Text>
                  </Pressable>
                </View>
              </View>

              {/* Mobile Interactive Sub-Categories Tabs */}
              {subCats.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.subCatPillRow, { marginTop: 4, marginBottom: 10 }]}
                >
                  <Pressable
                    onPress={() => setSelectedSubCatId(null)}
                    style={[
                      styles.subCatTabPill,
                      !selectedSubCatId && styles.subCatTabPillActive,
                    ]}
                  >
                    <Ionicons
                      name="home-outline"
                      size={12}
                      color={!selectedSubCatId ? "#FFFFFF" : "#235E50"}
                    />
                    <Text
                      style={[
                        styles.subCatTabPillText,
                        !selectedSubCatId && styles.subCatTabPillTextActive,
                      ]}
                    >
                      {currentShelf ? (wordLabel(currentShelf.name, lang) || currentShelf.name) : t("shelvesHeader", lang)} (All)
                    </Text>
                    <View
                      style={[
                        styles.subCatTabCountBadge,
                        !selectedSubCatId && styles.subCatTabCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.subCatTabCountText,
                          !selectedSubCatId && styles.subCatTabCountTextActive,
                        ]}
                      >
                        {currentShelf?.words.length || 0}
                      </Text>
                    </View>
                  </Pressable>

                  {subCats.map((sc) => {
                    const isSubActive = selectedSubCatId === sc.id;
                    const subLetter = verbFolderLetter(sc);
                    const subPicUri = !subLetter ? categoryPictureFor(sc).uri : undefined;
                    return (
                      <Pressable
                        key={sc.id}
                        onPress={() => setSelectedSubCatId(sc.id)}
                        style={[
                          styles.subCatTabPill,
                          isSubActive && styles.subCatTabPillActive,
                          sc.hidden && styles.shelfRowHidden,
                        ]}
                      >
                        {subPicUri ? (
                          <SmartImage
                            source={{ uri: subPicUri }}
                            style={{ width: 20, height: 20, borderRadius: 4, resizeMode: "contain", backgroundColor: "#FFFFFF" }}
                          />
                        ) : (
                          <Text style={[styles.subCatTabIcon, subLetter ? { fontWeight: "900" } : null]}>{subLetter ?? (sc.icon || "📁")}</Text>
                        )}
                        <Text
                          style={[
                            styles.subCatTabPillText,
                            isSubActive && styles.subCatTabPillTextActive,
                            sc.hidden && styles.textHiddenDim,
                          ]}
                        >
                          {wordLabel(sc.name, lang) || sc.name}
                        </Text>
                        <View
                          style={[
                            styles.subCatTabCountBadge,
                            isSubActive && styles.subCatTabCountBadgeActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subCatTabCountText,
                              isSubActive && styles.subCatTabCountTextActive,
                            ]}
                          >
                            {sc.words.length}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {/* Search Bar & Add Words */}
              <View style={[styles.mobileSearchRow, isRtl && { flexDirection: "row-reverse" }]}>
                <View style={[styles.mobileSearchWrap, { flex: 1 }]}>
                  <Ionicons name="search" size={15} color="#8A9590" />
                  <TextInput
                    value={wordSearch}
                    onChangeText={setWordSearch}
                    placeholder={t("findAWordPlaceholder", lang)}
                    placeholderTextColor="#8A9590"
                    style={styles.searchInput}
                  />
                  {wordSearch ? (
                    <Pressable onPress={() => setWordSearch("")} hitSlop={6}>
                      <Ionicons name="close-circle" size={15} color="#8A9590" />
                    </Pressable>
                  ) : null}
                </View>

                <Pressable
                  onPress={openAddWordUnified}
                  style={styles.mobileAddWordBtn}
                  accessibilityLabel="Add words"
                >
                  <Ionicons name="add" size={16} color="#FFFFFF" />
                  <Ionicons name="mic" size={13} color="#FFFFFF" />
                  <Text style={styles.mobileAddWordBtnText}>Add words</Text>
                </Pressable>
              </View>

              {/* Order Toggle for Mobile */}
              <View style={[styles.sortToggleRowMobile, isRtl && { flexDirection: "row-reverse" }]}>
                <Pressable
                  onPress={() => handleToggleWordOrder("alphabetical")}
                  style={[styles.sortBtnMobile, wordSortMode === "alphabetical" && styles.sortBtnActiveMobile]}
                >
                  <Ionicons name="text" size={12} color={wordSortMode === "alphabetical" ? "#FFFFFF" : "#235E50"} />
                  <Text style={[styles.sortBtnTextMobile, wordSortMode === "alphabetical" && styles.sortBtnTextActiveMobile]}>
                    A-Z
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleToggleWordOrder("as-spoken")}
                  style={[styles.sortBtnMobile, wordSortMode === "as-spoken" && styles.sortBtnActiveMobile]}
                >
                  <Ionicons name="mic-outline" size={12} color={wordSortMode === "as-spoken" ? "#FFFFFF" : "#235E50"} />
                  <Text style={[styles.sortBtnTextMobile, wordSortMode === "as-spoken" && styles.sortBtnTextActiveMobile]}>
                    As Spoken
                  </Text>
                </Pressable>
              </View>

              {/* Table Header */}
              <View style={styles.tableHead}>
                <Text style={[styles.colHead, { flex: 1.8 }]}>{t("colWord", lang)}</Text>
                {/* Hidden for now — uncomment to restore USE & LAST columns
                <Text style={[styles.colHead, { flex: 1, textAlign: "center" }]}>USE</Text>
                <Text style={[styles.colHead, { flex: 1, textAlign: "center" }]}>LAST</Text>
                */}
                <Text style={[styles.colHead, { width: 100, textAlign: "right" }]}>{t("colActions", lang)}</Text>
              </View>

              {displayWords.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <Text style={styles.emptyIcon}>📝</Text>
                  <Text style={styles.emptyTitle}>No words in this shelf</Text>
                  <Pressable
                    onPress={openAddWordUnified}
                    style={[styles.actionPillBtn, { marginTop: 12 }]}
                  >
                    <Ionicons name="add" size={16} color="#FFFFFF" />
                    <Ionicons name="mic" size={14} color="#FFFFFF" />
                    <Text style={styles.actionPillBtnText}>Add words</Text>
                  </Pressable>
                </View>
              ) : (
                displayWords.map((w) => {
                  const sym = getWordSymbol(w.label, w.emoji);
                  const wordPicUri = resolveBoardWordPictureUri(w, activeCategory || currentShelf);
                  const wordGlyph = !wordPicUri ? resolveBoardWordGlyph(w) : null;
                  return (
                    <View
                      key={w.id}
                      style={[styles.tableRow, w.hidden && styles.wordRowHidden, isRtl && { flexDirection: "row-reverse" }]}>
                      <View style={[styles.colCell, { flex: 1.8, flexDirection: isRtl ? "row-reverse" : "row", alignItems: "center", gap: 8 }]}>
                        <Pressable
                          onPress={() => {
                            setImagePickerTarget({
                              type: "tableWord",
                              wordId: w.id,
                              label: w.label,
                              currentUri: wordPicUri,
                            });
                          }}
                          style={[styles.wordBadgeIcon, { backgroundColor: wordPicUri || wordGlyph ? "#FFFFFF" : sym.bg, overflow: "hidden", borderWidth: wordGlyph ? 1 : 0, borderColor: "#E2E8F0" }]}
                          accessibilityLabel={`Change picture for ${w.label}`}
                          hitSlop={4}
                        >
                          {wordPicUri ? (
                            <SmartImage
                              source={{ uri: wordPicUri }}
                              style={{ width: 32, height: 32, borderRadius: 6, resizeMode: "contain" }}
                            />
                          ) : wordGlyph ? (
                            <Text style={{ fontSize: wordGlyph.text.length >= 3 ? 13 : wordGlyph.text.length === 2 ? 17 : 22, fontWeight: "900", color: wordGlyph.color }}>
                              {wordGlyph.text}
                            </Text>
                          ) : (
                            <Text style={[styles.wordBadgeIconText, { color: sym.color }]}>
                              {sym.symbol}
                            </Text>
                          )}
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            playWord(
                              {
                                label: wordLabel(w.phrase || w.label, lang),
                                audioUri: w.audioUri,
                                useTextToSpeech: w.useTextToSpeech,
                              },
                              lang,
                              settings.speechRate
                            );
                          }}
                          style={{ flex: 1, paddingRight: 16 }}
                        >
                          <Text
                            style={[
                              styles.wordLabelText,
                              { textAlign: "left" },
                              w.hidden && styles.textHiddenDim,
                            ]}
                            numberOfLines={1}
                          >
                            {wordLabel(w.label, lang) || w.label}
                          </Text>
                          {w.hidden && (
                            <Text style={[styles.wordHiddenNote, isRtl && { textAlign: "right" }]}>{t("hiddenFromChildNote", lang)}</Text>
                          )}
                        </Pressable>
                      </View>

                      {/* Hidden for now — uncomment to restore USE & LAST cells
                      <View style={[styles.colCell, { flex: 1, alignItems: "center" }]}>
                        <View style={styles.useCountPill}>
                          <Text style={styles.useCountPillText}>
                            {w.useCount ? `${w.useCount}x` : "0x"}
                          </Text>
                        </View>
                      </View>

                      <View style={[styles.colCell, { flex: 1, alignItems: "center" }]}>
                        <Text style={styles.lastUsedDateText} numberOfLines={1}>
                          {formatLastUsed(w.lastUsedAt)}
                        </Text>
                      </View>
                      */}

                      <View style={[styles.colCell, { width: 100, flexDirection: "row", justifyContent: "flex-end", gap: 10 }]}>
                        {/* Edit Word Button */}
                        <Pressable
                          onPress={() => setEditorWord(w)}
                          hitSlop={6}
                          accessibilityLabel={`Edit ${w.label}`}
                        >
                          <Ionicons name="pencil-outline" size={21} color="#235E50" />
                        </Pressable>

                        {/* Eye Toggle */}
                        <Pressable
                          onPress={() => toggleWordHidden(w.id, !w.hidden)}
                          hitSlop={6}
                        >
                          <Ionicons
                            name={w.hidden ? "eye-off" : "eye-outline"}
                            size={21}
                            color={w.hidden ? "#B8AFA2" : "#235E50"}
                          />
                        </Pressable>

                        {/* Working Delete */}
                        <Pressable
                          onPress={() =>
                            setDeleteTarget({
                              type: "word",
                              id: w.id,
                              name: w.label,
                            })
                          }
                          hitSlop={6}
                        >
                          <Ionicons name="trash-outline" size={21} color="#A39D90" />
                        </Pressable>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          </ScrollView>
        )}
      </SafeAreaView>

      {/* MODAL: Working Delete Confirmation Dialog (Reliable on Web + Mobile) */}
      <Modal
        visible={deleteTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t("deleteConfirmTitle", lang).replace("{type}", deleteTarget?.type === "shelf" ? t("shelvesHeader", lang) : t("colWord", lang))}</Text>
              <Pressable
                onPress={() => setDeleteTarget(null)}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            <Text style={styles.deleteConfirmMessage}>
              Are you sure you want to delete{" "}
              <Text style={{ fontWeight: "800", color: "#1A3830" }}>
                "{deleteTarget?.name}"
              </Text>
              ? This action cannot be undone.
            </Text>

            <View style={styles.modalFooter}>
              <Pressable onPress={() => setDeleteTarget(null)} style={styles.cancelTextBtn}>
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable
                onPress={executeDelete}
                style={[styles.actionPillBtn, { backgroundColor: "#C44545" }]}
              >
                <Ionicons name="trash" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>{t("confirmDeleteBtn", lang)}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL: Edit Category / Shelf (Parent Editing) */}
      <Modal
        visible={editCatOpen && catToEdit !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setEditCatOpen(false);
          setCatToEdit(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: "90%" }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {catToEdit?.parentCategoryId ? "Edit Sub-Category" : "Edit Shelf / Category"}
              </Text>
              <Pressable
                onPress={() => {
                  setEditCatOpen(false);
                  setCatToEdit(null);
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Category Name */}
              <Text style={styles.fieldLabel}>Category name</Text>
              <TextInput
                value={editCatName}
                onChangeText={setEditCatName}
                placeholder="e.g. Food, Actions, Drinks, Toys"
                placeholderTextColor="#9E9E9E"
                style={styles.inputBoxCoral}
              />

              {/* Category Icon / Emoji */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Icon / Emoji</Text>
              <View style={styles.editCatIconWrap}>
                <TextInput
                  value={editCatIcon}
                  onChangeText={setEditCatIcon}
                  style={styles.editCatCustomIconInput}
                  maxLength={4}
                />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.editCatIconRow}>
                  {["💬", "🍽️", "⚡", "😊", "♡", "🧸", "🎨", "🏫", "⚽", "🛁", "🎸", "🚗", "🍎", "💧", "👗", "💊", "🛏️", "💻", "🐶", "⭐", "📁"].map((ic) => (
                    <Pressable
                      key={ic}
                      onPress={() => setEditCatIcon(ic)}
                      style={[
                        styles.editCatIconChip,
                        editCatIcon === ic && styles.editCatIconChipActive,
                      ]}
                    >
                      <Text style={styles.editCatIconText}>{ic}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>

              {/* Theme Color */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Theme color</Text>
              <View style={styles.colorSwatchesRow}>
                {[
                  "#235E50",
                  "#4A7FE6",
                  "#E67E22",
                  "#8A6BC9",
                  "#5C9A58",
                  "#C96B6B",
                  "#D46CAE",
                  "#D5E8DF",
                  "#FCE7D6",
                  "#D6ECFA",
                ].map((c) => {
                  const isSelected = editCatColor === c;
                  return (
                    <Pressable
                      key={c}
                      onPress={() => setEditCatColor(c)}
                      style={[
                        styles.colorSwatch,
                        { backgroundColor: c },
                        isSelected && styles.colorSwatchSelected,
                      ]}
                    />
                  );
                })}
              </View>

              {/* Category Picture / Pictogram */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Category Picture (Optional)</Text>
              <View style={styles.editCatPicRow}>
                {editCatImageUri ? (
                  <View style={styles.editCatPicPreviewWrap}>
                    <SmartImage source={{ uri: editCatImageUri }} style={styles.editCatPicPreview} />
                    <Pressable
                      onPress={() => setEditCatImageUri(undefined)}
                      style={styles.editCatPicRemoveBtn}
                      hitSlop={6}
                    >
                      <Ionicons name="close-circle" size={20} color="#C44545" />
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.editCatPicEmptyWrap}>
                    <Text style={{ fontSize: 24 }}>{editCatIcon || "📁"}</Text>
                  </View>
                )}

                <Pressable
                  onPress={() =>
                    setImagePickerTarget({
                      type: "editCat",
                      label: editCatName.trim() || catToEdit?.name || "Category",
                      currentUri: editCatImageUri,
                    })
                  }
                  style={styles.editCatPickPicBtn}
                >
                  <Ionicons name="images-outline" size={16} color="#235E50" />
                  <Text style={styles.editCatPickPicBtnText}>
                    {editCatImageUri ? "Change Picture" : "Choose Picture"}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  setEditCatOpen(false);
                  setCatToEdit(null);
                }}
                style={styles.cancelTextBtn}
              >
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable
                onPress={handleSaveEditCategory}
                style={styles.actionPillBtn}
                disabled={!editCatName.trim()}
              >
                <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>Save Changes</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL: Voice Category & Word Creator (Caregiver Space) */}
      <Modal
        visible={voiceOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          stopVoiceCapture();
          setVoiceOpen(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: "90%" }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={styles.voiceModalIconBubble}>
                  <Ionicons name="mic" size={18} color="#235E50" />
                </View>
                <View>
                  <Text style={styles.modalTitle}>Voice Add</Text>
                  <Text style={styles.modalSubHeader}>Create shelf, sub-category, or words by voice</Text>
                </View>
              </View>
              <Pressable
                onPress={() => {
                  stopVoiceCapture();
                  setVoiceOpen(false);
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Live Microphone Box */}
              <View style={[styles.voiceMicLiveBox, voiceListening ? styles.voiceMicLiveBoxActive : null]}>
                <Pressable
                  onPress={() => (voiceListening ? stopVoiceCapture() : startVoiceCapture())}
                  style={[styles.voiceMicCircleBtn, voiceListening ? styles.voiceMicCircleBtnActive : null]}
                >
                  <Ionicons name={voiceListening ? "mic" : "mic-outline"} size={32} color="#FFFFFF" />
                </Pressable>

                <Text style={styles.voiceMicStatusText}>
                  {voiceListening
                    ? "Listening… keep going step by step, pauses are fine. Tap the mic when you're done"
                    : voicePlan
                    ? "Tap microphone to add more — e.g. \"pets mein dog cat\""
                    : "Tap microphone to speak"}
                </Text>
                {/* Live mic status: is it really on, how loud, or the real error */}
                <VoiceMicStatus />
                <Text style={styles.voiceExampleHint}>
                  Try: "create category of name of apple" or "fruits" or "add word pizza"
                </Text>
                <Text style={styles.voiceExampleHint}>
                  All at once: "category fruits sub category citrus words orange, lemon category animals sub category pets words dog, cat"
                </Text>

                {/* Spoken Transcript Bubble */}
                <View style={styles.voiceTranscriptWrap}>
                  <Text style={styles.voiceTranscriptLabel}>What you said:</Text>
                  <Text style={styles.voiceTranscriptText}>
                    "{voiceRawTranscript || (voiceListening ? "Listening..." : "Waiting for voice...")}"
                  </Text>
                </View>

                {/* Type it instead — same understanding as speech, for when the mic can't hear well */}
                <View style={styles.voiceTypedRow}>
                  <TextInput
                    value={voiceTypedText}
                    onChangeText={setVoiceTypedText}
                    onSubmitEditing={submitTypedVoice}
                    placeholder="Or type it: category vehicle sub category car words toyota, honda"
                    placeholderTextColor="#8A9590"
                    style={styles.voiceTypedInput}
                    returnKeyType="done"
                  />
                  <Pressable onPress={submitTypedVoice} style={styles.voiceTypedBtn} accessibilityLabel="Use typed text">
                    <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
                  </Pressable>
                </View>

                {/* Quick Simulation / Test Voice Chips */}
                <View style={{ marginTop: 10, width: "100%" }}>
                  <Text style={{ fontSize: 11, fontWeight: "700", color: "#6A7B76", marginBottom: 6, textTransform: "uppercase" }}>
                    Quick Voice Test Samples:
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {[
                      "create category of vehicles and create subject of car turk and bike",
                      "category vehicles sub category car truck and bike",
                      "add word name of apple",
                      "category fruits sub category citrus words orange, lemon sub category berries words strawberry and grapes category animals sub categories pets and farm",
                      "categories fruits, animals, vehicles",
                      "fruits with subcategories berries, citrus, melons",
                      "subcategories breakfast, lunch, dinner, drinks",
                      "add words pizza, burger, pasta, fries",
                      "eat, run, sleep, walk",
                    ].map((sample) => (
                      <Pressable
                        key={sample}
                        onPress={() => {
                          voicePlanAtMicStart.current = null;
                          setVoiceRawTranscript(sample);
                          applyVoiceText(sample, true);
                        }}
                        style={{
                          backgroundColor: "#FFFFFF",
                          borderWidth: 1,
                          borderColor: "#CCDCD5",
                          borderRadius: 14,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: "#1F594A", fontWeight: "600" }}>
                          🎤 "{sample}"
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              </View>

              {/* Target Type Selector (Auto-detected, user can toggle) — hidden for a full spoken tree */}
              {!voicePlan?.nested && (<>
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>What would you like to create?</Text>
              <View style={styles.voiceTypeRow}>
                <Pressable
                  onPress={() => { setVoiceTargetType("category"); retypeFlatVoicePlan("category"); }}
                  style={[styles.voiceTypePill, voiceTargetType === "category" && styles.voiceTypePillActive]}
                >
                  <Ionicons
                    name="folder-outline"
                    size={14}
                    color={voiceTargetType === "category" ? "#FFFFFF" : "#235E50"}
                  />
                  <Text
                    style={[
                      styles.voiceTypePillText,
                      voiceTargetType === "category" && styles.voiceTypePillTextActive,
                    ]}
                  >
                    Main Shelf
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => { setVoiceTargetType("subcategory"); retypeFlatVoicePlan("subcategory"); }}
                  style={[styles.voiceTypePill, voiceTargetType === "subcategory" && styles.voiceTypePillActive]}
                >
                  <Ionicons
                    name="file-tray-stacked-outline"
                    size={14}
                    color={voiceTargetType === "subcategory" ? "#FFFFFF" : "#235E50"}
                  />
                  <Text
                    style={[
                      styles.voiceTypePillText,
                      voiceTargetType === "subcategory" && styles.voiceTypePillTextActive,
                    ]}
                  >
                    Sub-category
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => { setVoiceTargetType("word"); retypeFlatVoicePlan("word"); }}
                  style={[styles.voiceTypePill, voiceTargetType === "word" && styles.voiceTypePillActive]}
                >
                  <Ionicons
                    name="chatbubble-outline"
                    size={14}
                    color={voiceTargetType === "word" ? "#FFFFFF" : "#235E50"}
                  />
                  <Text
                    style={[
                      styles.voiceTypePillText,
                      voiceTargetType === "word" && styles.voiceTypePillTextActive,
                    ]}
                  >
                    Word(s)
                  </Text>
                </Pressable>
              </View>
              </>)}

              {/* If Sub-category chosen: Target Parent Shelf Selector */}
              {voiceTargetType === "subcategory" && (!voicePlan || voicePlan.shelves.some((s) => s.name === null)) && (
                <View style={{ marginTop: 10, marginBottom: 4 }}>
                  <Text style={styles.fieldLabel}>Choose Parent Shelf</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modalTargetRow}>
                    {cats.map((c) => {
                      const isSelected = (voiceShelfId || currentShelf?.id) === c.id;
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => setVoiceShelfId(c.id)}
                          style={[styles.modalTargetPill, isSelected && styles.modalTargetPillActive]}
                        >
                          <Text style={[styles.modalTargetPillText, isSelected && styles.modalTargetPillTextActive]}>
                            {c.icon || "📁"} {c.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* If Word(s) chosen: 2-Step Category & Sub-category Selector */}
              {voiceTargetType === "word" && (!voicePlan || voicePlan.shelves.some((s) => s.name === null)) && (
                <View style={{ marginTop: 10, marginBottom: 4 }}>
                  <Text style={styles.fieldLabel}>1. Choose Shelf (Category)</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.modalTargetRow, { marginBottom: 6 }]}>
                    {cats.map((c) => {
                      const isSelected = (voiceShelfId || currentShelf?.id) === c.id;
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => {
                            setVoiceShelfId(c.id);
                            setVoiceSubCatId(null);
                          }}
                          style={[styles.modalTargetPill, isSelected && styles.modalTargetPillActive]}
                        >
                          <Text style={[styles.modalTargetPillText, isSelected && styles.modalTargetPillTextActive]}>
                            {c.icon || "📁"} {c.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
                    <Text style={styles.fieldLabel}>
                      2. Choose Sub-category in "{voiceTargetShelf?.name || "Shelf"}"
                    </Text>
                    {voiceSubCatId && voiceTargetSubCats.some((s) => s.id === voiceSubCatId) && (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#E7F3EE", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 }}>
                        <Ionicons name="checkmark-circle" size={11} color="#235E50" />
                        <Text style={{ fontSize: 10, color: "#235E50", fontWeight: "700" }}>
                          Target: {getCategory(voiceSubCatId)?.name}
                        </Text>
                      </View>
                    )}
                  </View>
                  {voiceTargetSubCats.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modalTargetRow}>
                      <Pressable
                        onPress={() => setVoiceSubCatId(null)}
                        style={[styles.modalTargetPill, !voiceSubCatId && styles.modalTargetPillActive]}
                      >
                        <Text style={[styles.modalTargetPillText, !voiceSubCatId && styles.modalTargetPillTextActive]}>
                          ★ Directly in "{voiceTargetShelf?.name || "Shelf"}"
                        </Text>
                      </Pressable>
                      {voiceTargetSubCats.map((sc) => (
                        <Pressable
                          key={sc.id}
                          onPress={() => setVoiceSubCatId(sc.id)}
                          style={[styles.modalTargetPill, voiceSubCatId === sc.id && styles.modalTargetPillActive]}
                        >
                          <Text style={[styles.modalTargetPillText, voiceSubCatId === sc.id && styles.modalTargetPillTextActive]}>
                            {sc.icon || "📁"} {sc.name}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : (
                    <View style={[styles.noSubCatsBox, { backgroundColor: "#E7F3EE", borderColor: "#A5D6A7" }]}>
                      <Ionicons name="checkmark-circle-outline" size={16} color="#235E50" />
                      <Text style={[styles.noSubCatsText, { color: "#235E50" }]}>
                        "{voiceTargetShelf?.name}" has no sub-categories. Words will be created directly inside "{voiceTargetShelf?.name}".
                      </Text>
                    </View>
                  )}
                </View>
              )}

              {/* Clean Output Preview (Filtered of Noise) */}
              {!voicePlan && (
              <View style={styles.voiceSmartFilterBanner}>
                <Ionicons name="sparkles" size={16} color="#1F594A" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.voiceSmartFilterTitle}>
                    Noise & Boilerplate Filtered
                  </Text>
                  <Text style={styles.voiceSmartFilterSub}>
                    Commands like "create category of name of apple" or lists like "fruits, animals, vehicles" are cleanly parsed with picture & emoji matched.
                  </Text>
                </View>
              </View>
              )}

              {/* Voice Word Sort Mode Toggle */}
              <View style={styles.voiceSortToggleRow}>
                <Text style={styles.voiceSortToggleLabel}>Save Word Order:</Text>
                <Pressable
                  onPress={() => setVoiceWordSortMode("alphabetical")}
                  style={[styles.voiceSortBtn, voiceWordSortMode === "alphabetical" && styles.voiceSortBtnActive]}
                >
                  <Ionicons name="text" size={12} color={voiceWordSortMode === "alphabetical" ? "#FFFFFF" : "#235E50"} />
                  <Text style={[styles.voiceSortBtnText, voiceWordSortMode === "alphabetical" && styles.voiceSortBtnTextActive]}>
                    A-Z (Alphabetical)
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setVoiceWordSortMode("as-spoken")}
                  style={[styles.voiceSortBtn, voiceWordSortMode === "as-spoken" && styles.voiceSortBtnActive]}
                >
                  <Ionicons name="mic-outline" size={12} color={voiceWordSortMode === "as-spoken" ? "#FFFFFF" : "#235E50"} />
                  <Text style={[styles.voiceSortBtnText, voiceWordSortMode === "as-spoken" && styles.voiceSortBtnTextActive]}>
                    As Spoken (Original)
                  </Text>
                </Pressable>
              </View>

              {/* Full tree spoken in one sentence: shelves -> sub-categories -> words */}
              {voicePlan && (
                <View style={{ marginTop: 12 }}>
                  <View style={styles.bulkPreviewHeaderRow}>
                    <Text style={styles.bulkPreviewTitle}>
                      {voicePlan.shelfCount} shelves · {voicePlan.subCount} sub-categories · {voicePlan.wordCount} words
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text style={styles.bulkImageTip}>Tap 🖼️ to pick photo</Text>
                      <Pressable
                        onPress={resetVoicePlan}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          backgroundColor: "#FEE2E2",
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 8,
                        }}
                        accessibilityLabel="Clear all items and start over"
                      >
                        <Ionicons name="trash-outline" size={12} color="#DC2626" />
                        <Text style={{ fontSize: 11, fontWeight: "700", color: "#DC2626" }}>Clear All</Text>
                      </Pressable>
                    </View>
                  </View>
                  <Text style={[styles.fieldHint, { marginBottom: 6 }]}>
                    ✏️ Check the list: tap any name to fix it, ✕ to remove, or + to add. Nothing is created until you press the button below.
                  </Text>
                  <View style={styles.bulkItemsList}>
                    {voicePlanRows.map((row) => {
                      const customImg = voicePlanImages[row.key];
                      const displayImg = customImg || voiceAutoImage(row.name);
                      const isV = row.kind === "word" && !!generateAllVerbForms(row.name);
                      const openPicker = () =>
                        setImagePickerTarget({ type: "voicePlan", label: row.key, currentUri: displayImg });
                      return (
                        <View
                          key={row.key}
                          style={[
                            styles.bulkWordItemCard,
                            isV && styles.bulkWordItemCardVerb,
                            { marginLeft: row.level * 14 },
                          ]}
                        >
                          <Pressable onPress={openPicker} style={styles.bulkWordItemThumbWrap} accessibilityLabel={`Choose picture for ${row.name}`}>
                            {displayImg ? (
                              <SmartImage source={{ uri: displayImg }} style={styles.bulkWordItemThumb} />
                            ) : (
                              <Text style={{ fontSize: 20 }}>{row.kind === "word" ? "🔹" : getCategoryIconForName(row.name)}</Text>
                            )}
                            <View style={styles.bulkWordThumbBadge}>
                              <Ionicons name="camera" size={9} color="#FFFFFF" />
                            </View>
                          </Pressable>

                          <View style={{ flex: 1, minWidth: 0 }}>
                            <TextInput
                              value={row.name}
                              onChangeText={(txt) => renameVoiceNode(row.key, txt)}
                              placeholder={row.kind === "shelf" ? "Shelf name" : row.kind === "sub" ? "Sub-category name" : "Word"}
                              placeholderTextColor="#9E9E9E"
                              autoFocus={!row.name}
                              style={[
                                styles.bulkWordItemName,
                                {
                                  paddingVertical: 2,
                                  paddingHorizontal: 6,
                                  borderWidth: 1,
                                  borderColor: row.name.trim() ? "#DCE7E2" : "#E8A0A0",
                                  borderRadius: 6,
                                  backgroundColor: "#FFFFFF",
                                },
                              ]}
                            />
                            <Text style={[styles.bulkWordItemType, isV ? styles.bulkWordItemTypeVerb : styles.bulkWordItemTypeNoun]}>
                              {row.kind === "shelf"
                                ? "📁 Main shelf"
                                : row.kind === "sub"
                                ? `📑 Sub-category in "${row.parent}"`
                                : isV
                                ? `✨ Verb (4 forms) in "${row.parent}"`
                                : `🔹 Word in "${row.parent}"`}
                            </Text>
                            {row.kind !== "word" && (
                              <Pressable onPress={() => addVoiceChild(row.key, row.kind === "shelf" ? "sub" : "word")} hitSlop={6}>
                                <Text style={{ fontSize: 11, fontWeight: "700", color: "#235E50", marginTop: 3 }}>
                                  {row.kind === "shelf" ? "+ Sub-category" : "+ Word"}
                                </Text>
                              </Pressable>
                            )}
                          </View>

                          <View style={{ alignItems: "flex-end", gap: 6 }}>
                            <Pressable onPress={openPicker} style={[styles.bulkPickImgBtn, customImg ? styles.bulkPickImgBtnActive : null]}>
                              <Ionicons name={customImg ? "checkmark-circle" : "image"} size={13} color={customImg ? "#1F594A" : "#FFFFFF"} />
                              <Text style={[styles.bulkPickImgBtnText, customImg ? styles.bulkPickImgBtnTextActive : null]}>
                                {customImg ? "Photo set" : "Picture"}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => removeVoiceNode(row.key)}
                              hitSlop={6}
                              accessibilityLabel={`Remove ${row.name}`}
                              style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
                            >
                              <Ionicons name="close-circle-outline" size={14} color="#C44545" />
                              <Text style={{ fontSize: 11, fontWeight: "700", color: "#C44545" }}>Remove</Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                  <Pressable
                    onPress={() =>
                      editVoicePlan((shelves) => {
                        shelves.push({ id: `s.n${Date.now()}`, name: "", subs: [], words: [] });
                      })
                    }
                    style={{ alignSelf: "flex-start", marginTop: 8 }}
                    hitSlop={6}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "800", color: "#235E50" }}>+ Shelf</Text>
                  </Pressable>
                </View>
              )}

              {/* Detected Bulk Items Tag Cloud / Chips */}
              {!voicePlan && voiceItems.length > 1 && (
                <View style={styles.voiceBulkItemsBox}>
                  <View style={styles.voiceBulkItemsHeader}>
                    <Ionicons name="flash" size={14} color="#1F594A" />
                    <Text style={styles.voiceBulkItemsTitle}>
                      ⚡ Detected {voiceItems.length} {voiceTargetType === "category" ? "Shelves" : voiceTargetType === "subcategory" ? "Sub-categories" : "Words"} in Bulk:
                    </Text>
                  </View>
                  <View style={styles.voiceBulkChipsWrap}>
                    {voiceItems.map((item, idx) => (
                      <View key={`${item}-${idx}`} style={styles.voiceBulkChip}>
                        <Text style={{ fontSize: 13 }}>{getCategoryIconForName(item)}</Text>
                        <Text style={styles.voiceBulkChipText}>{item}</Text>
                        <Pressable
                          onPress={() => {
                            const next = voiceItems.filter((_, i) => i !== idx);
                            setVoiceItems(next);
                            if (next.length > 0) setVoiceName(next[0]);
                          }}
                          hitSlop={6}
                        >
                          <Ionicons name="close-circle" size={14} color="#777777" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                  <Text style={{ fontSize: 11, color: "#235E50", marginTop: 6, fontWeight: "500" }}>
                    ✨ All {voiceItems.length} items will be created together with matching icons & colors.
                  </Text>
                </View>
              )}

              {/* Detected Sub-categories if hierarchical */}
              {!voicePlan && voiceSubItems.length > 0 && (
                <View style={[styles.voiceBulkItemsBox, { backgroundColor: "#EBF5F1", borderColor: "#A2CEC0" }]}>
                  <View style={styles.voiceBulkItemsHeader}>
                    <Ionicons name="file-tray-stacked-outline" size={14} color="#1F594A" />
                    <Text style={styles.voiceBulkItemsTitle}>
                      📑 Sub-categories under "{voiceName || voiceItems[0]}":
                    </Text>
                  </View>
                  <View style={styles.voiceBulkChipsWrap}>
                    {voiceSubItems.map((sub, idx) => (
                      <View key={`${sub}-${idx}`} style={styles.voiceBulkChip}>
                        <Text style={{ fontSize: 13 }}>{getCategoryIconForName(sub)}</Text>
                        <Text style={styles.voiceBulkChipText}>{sub}</Text>
                        <Pressable
                          onPress={() => {
                            setVoiceSubItems((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          hitSlop={6}
                        >
                          <Ionicons name="close-circle" size={14} color="#777777" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {/* Clean Name Input (Parent can edit if needed) — not used when a full tree was spoken */}
              {!voicePlan && (<>
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>
                {voiceTargetType === "word" ? "Word / Items to add" : "Category name"}
              </Text>
              <TextInput
                value={voiceName}
                onChangeText={(txt) => {
                  setVoiceName(txt);
                  const parsed = parseVoiceCategoryCommand(txt);
                  setVoiceIcon(parsed.icon);
                  if (parsed.imageUri) setVoiceImageUri(parsed.imageUri);
                }}
                placeholder="e.g. Apple"
                placeholderTextColor="#9E9E9E"
                style={styles.inputBoxCoral}
              />

              {/* Icon & Picture */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Icon & Picture</Text>
              <View style={styles.editCatPicRow}>
                {voiceImageUri ? (
                  <View style={styles.editCatPicPreviewWrap}>
                    <SmartImage source={{ uri: voiceImageUri }} style={styles.editCatPicPreview} />
                    <Pressable
                      onPress={() => setVoiceImageUri(undefined)}
                      style={styles.editCatPicRemoveBtn}
                      hitSlop={6}
                    >
                      <Ionicons name="close-circle" size={20} color="#C44545" />
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.editCatPicEmptyWrap}>
                    <Text style={{ fontSize: 24 }}>{voiceIcon || "📁"}</Text>
                  </View>
                )}

                <Pressable
                  onPress={() =>
                    setImagePickerTarget({
                      type: "voiceCat",
                      label: voiceName.trim() || "Item",
                      currentUri: voiceImageUri,
                    })
                  }
                  style={styles.editCatPickPicBtn}
                >
                  <Ionicons name="images-outline" size={16} color="#235E50" />
                  <Text style={styles.editCatPickPicBtnText}>
                    {voiceImageUri ? "Change Picture" : "Choose Picture"}
                  </Text>
                </Pressable>
              </View>

              {/* Color Swatches */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Theme color</Text>
              <View style={styles.colorSwatchesRow}>
                {PASTEL_PALETTE.map((c) => {
                  const isSelected = voiceColor === c;
                  return (
                    <Pressable
                      key={c}
                      onPress={() => setVoiceColor(c)}
                      style={[
                        styles.colorSwatch,
                        { backgroundColor: c },
                        isSelected && styles.colorSwatchSelected,
                      ]}
                    />
                  );
                })}
              </View>
              </>)}
            </ScrollView>

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  stopVoiceCapture();
                  setVoiceOpen(false);
                }}
                style={styles.cancelTextBtn}
              >
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable
                onPress={handleSaveVoice}
                style={styles.actionPillBtn}
                disabled={!voicePlan && !voiceName.trim() && voiceItems.length === 0}
              >
                <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>
                  {voicePlan?.nested
                    ? "Create All"
                    : voicePlan
                    ? voicePlan.shelfCount > 0
                      ? voicePlan.shelfCount > 1 ? `Add ${voicePlan.shelfCount} Shelves` : "Add Shelf"
                      : voicePlan.subCount > 0
                      ? voicePlan.subCount > 1 ? `Add ${voicePlan.subCount} Sub-categories` : "Add Sub-category"
                      : voicePlan.wordCount > 1 ? `Add ${voicePlan.wordCount} Words` : "Add Word"
                    : voiceTargetType === "category"
                    ? voiceItems.length > 1
                      ? `Add ${voiceItems.length} Shelves in Bulk`
                      : voiceSubItems.length > 0
                      ? `Add Shelf + ${voiceSubItems.length} Sub-categories`
                      : "Add Shelf"
                    : voiceTargetType === "subcategory"
                    ? voiceItems.length > 1
                      ? `Add ${voiceItems.length} Sub-categories in Bulk`
                      : "Add Sub-category"
                    : voiceItems.length > 1
                    ? `Add ${voiceItems.length} Words in Bulk`
                    : "Add Word"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 1: Add Sub-Category (Matches Screenshot 2) */}
      <Modal
        visible={subCatOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          stopListening();
          setSubCatVoiceActive(false);
          setSubCatOpen(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Add to {currentShelf ? currentShelf.name : t("shelvesHeader", lang)}
              </Text>
              <Pressable
                onPress={() => {
                  stopListening();
                  setSubCatVoiceActive(false);
                  setSubCatOpen(false);
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>Sub–category name(s)</Text>
            <View style={[styles.inputWithMicRow, subCatVoiceActive && styles.inputWithMicRowListening]}>
              <TextInput
                value={subCatName}
                onChangeText={setSubCatName}
                placeholder={subCatVoiceActive ? "Listening... Speak sub-categories" : "e.g. Breakfast, Lunch, Dinner, Snack"}
                placeholderTextColor={subCatVoiceActive ? "#235E50" : "#9E9E9E"}
                style={styles.inputBoxCoralWithMic}
                autoFocus={!subCatVoiceActive}
              />
              <Pressable
                onPress={toggleSubCatVoice}
                style={[styles.inputMicBtn, subCatVoiceActive && styles.inputMicBtnActive]}
                accessibilityLabel="Speak sub-categories"
              >
                <Ionicons
                  name={subCatVoiceActive ? "mic" : "mic-outline"}
                  size={20}
                  color={subCatVoiceActive ? "#FFFFFF" : "#235E50"}
                />
              </Pressable>
            </View>
            <Text style={styles.fieldHint}>
              Type or speak. Separate multiple sub-categories with commas or new lines.
            </Text>

            {subCatName.trim().length > 0 && (() => {
              const parsedSubCats = subCatName
                .split(/[\n,;]+/)
                .map((n) => n.trim())
                .filter(Boolean);

              if (parsedSubCats.length === 0) return null;

              if (parsedSubCats.length === 1) {
                const singleName = parsedSubCats[0];
                const customImg = bulkSubCatsImages[singleName] || bulkSubCatsImages[singleName.toLowerCase()];
                const autoImg = getPictogramUrl(singleName);
                const displayImg = customImg || autoImg || undefined;

                return (
                  <View style={{ marginTop: 12 }}>
                    <Text style={styles.fieldLabel}>Picture (3 Options)</Text>
                    <View style={styles.imagePickerRow}>
                      {displayImg ? (
                        <View style={styles.imagePreviewBox}>
                          <SmartImage source={{ uri: displayImg }} style={styles.imagePreviewThumb} />
                          {customImg ? (
                            <Pressable
                              onPress={() =>
                                setBulkSubCatsImages((prev) => {
                                  const next = { ...prev };
                                  delete next[singleName];
                                  delete next[singleName.toLowerCase()];
                                  return next;
                                })
                              }
                              style={styles.imagePreviewRemove}
                              hitSlop={6}
                              accessibilityLabel="Remove custom image"
                            >
                              <Ionicons name="close" size={12} color="#ffffff" />
                            </Pressable>
                          ) : null}
                        </View>
                      ) : (
                        <View style={styles.imagePlaceholderBox}>
                          <Ionicons name="image-outline" size={24} color="#8A9590" />
                        </View>
                      )}
                      <View style={{ flex: 1, gap: 3 }}>
                        <Pressable
                          onPress={() =>
                            setImagePickerTarget({
                              type: "bulkSubCat",
                              label: singleName,
                              currentUri: displayImg,
                            })
                          }
                          style={styles.pickImageBtn}
                        >
                          <Ionicons name="sparkles" size={14} color="#ffffff" />
                          <Text style={styles.pickImageBtnText}>
                            {customImg ? "Change Custom Picture" : displayImg ? "Change Picture" : "Choose Picture"}
                          </Text>
                        </Pressable>
                        <Text style={styles.imagePickerHint}>
                          1. Gallery • 2. App Library • 3. Chrome Search
                        </Text>
                      </View>
                    </View>
                  </View>
                );
              }

              return (
                <View style={[styles.bulkWordsListCard, { marginTop: 12 }]}>
                  <View style={styles.bulkWordsListHeader}>
                    <Ionicons name="sparkles" size={16} color="#235E50" />
                    <Text style={styles.bulkWordsListTitle}>
                      {parsedSubCats.length} sub-categories · Auto pictures (Tap photo to change):
                    </Text>
                  </View>
                  <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                    {parsedSubCats.map((sc, idx) => {
                      const customPic = bulkSubCatsImages[sc] || bulkSubCatsImages[sc.toLowerCase()];
                      const autoPic = getPictogramUrl(sc);
                      const displayPic = customPic || autoPic || undefined;

                      return (
                        <View key={idx} style={styles.bulkWordListRow}>
                          <Pressable
                            onPress={() =>
                              setImagePickerTarget({
                                type: "bulkSubCat",
                                label: sc,
                                currentUri: displayPic,
                              })
                            }
                            style={styles.bulkWordRowImageWrap}
                            accessibilityLabel={`Choose picture for ${sc}`}
                          >
                            {displayPic ? (
                              <SmartImage source={{ uri: displayPic }} style={styles.bulkWordRowThumb} />
                            ) : (
                              <Text style={{ fontSize: 18 }}>📁</Text>
                            )}
                            <View style={styles.bulkWordThumbCameraIcon}>
                              <Ionicons name="camera" size={8} color="#FFFFFF" />
                            </View>
                          </Pressable>
                          <Text style={styles.bulkWordRowLabel}>{capWord(sc)}</Text>
                          <Pressable
                            onPress={() =>
                              setImagePickerTarget({
                                type: "bulkSubCat",
                                label: sc,
                                currentUri: displayPic,
                              })
                            }
                            style={[styles.bulkRowPickImgBtn, customPic ? styles.bulkRowPickImgBtnActive : null]}
                          >
                            <Ionicons
                              name={customPic ? "checkmark-circle" : "image-outline"}
                              size={13}
                              color={customPic ? "#1F594A" : "#235E50"}
                            />
                            <Text style={[styles.bulkRowPickImgText, customPic ? styles.bulkRowPickImgTextActive : null]}>
                              {customPic ? "Photo set" : "Change photo"}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })()}

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  stopListening();
                  setSubCatVoiceActive(false);
                  setSubCatOpen(false);
                }}
                style={styles.cancelTextBtn}
              >
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable onPress={handleCreateSubCategory} style={styles.actionPillBtn}>
                <Ionicons name="add" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>
                  {subCatName.split(/[\n,;]+/).filter((w) => w.trim()).length > 1
                    ? `Add ${subCatName.split(/[\n,;]+/).filter((w) => w.trim()).length} sub-categories`
                    : "Add sub-category"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 2: Add a Word (Unified Single & Bulk with Voice & Type) */}
      <Modal
        visible={addWordOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          stopListening();
          setWordVoiceActive(false);
          setAddWordOpen(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Add words {modalTargetCatId ? `to ${getCategory(modalTargetCatId)?.name || ""}` : selectedSubCatId ? `to ${getCategory(selectedSubCatId)?.name || ""}` : currentShelf ? `to ${currentShelf.name}` : ""}
              </Text>
              <Pressable
                onPress={() => {
                  stopListening();
                  setWordVoiceActive(false);
                  setAddWordOpen(false);
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            {/* Target Category / Sub-Category Selector: Only shown when at root shelf level with no sub-category selected */}
            {!selectedSubCatId && subCats.length > 0 ? (
              <View style={{ marginBottom: 14 }}>
                <Text style={styles.fieldLabel}>Save words to</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.modalTargetRow}
                >
                  {currentShelf && (
                    <Pressable
                      onPress={() => setModalTargetCatId(currentShelf.id)}
                      style={[styles.modalTargetPill, (!modalTargetCatId || modalTargetCatId === currentShelf.id) && styles.modalTargetPillActive]}
                    >
                      <Text style={[styles.modalTargetPillText, (!modalTargetCatId || modalTargetCatId === currentShelf.id) && styles.modalTargetPillTextActive]}>
                        ★ Directly in "{currentShelf.name}"
                      </Text>
                    </Pressable>
                  )}
                  {subCats.map((sc) => (
                    <Pressable
                      key={sc.id}
                      onPress={() => setModalTargetCatId(sc.id)}
                      style={[
                        styles.modalTargetPill,
                        modalTargetCatId === sc.id && styles.modalTargetPillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.modalTargetPillText,
                          modalTargetCatId === sc.id && styles.modalTargetPillTextActive,
                        ]}
                      >
                        {sc.icon || "📁"} {sc.name}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>Word(s) or phrase</Text>
            <View style={[styles.inputWithMicRow, wordVoiceActive && styles.inputWithMicRowListening]}>
              <TextInput
                value={newWordText}
                onChangeText={setNewWordText}
                placeholder={wordVoiceActive ? "Listening... Speak words" : "e.g. Cook, Eat, Walk, Apple, Banana"}
                placeholderTextColor={wordVoiceActive ? "#235E50" : "#9E9E9E"}
                style={styles.inputBoxCoralWithMic}
                autoFocus={!wordVoiceActive}
              />
              <Pressable
                onPress={toggleWordVoice}
                style={[styles.inputMicBtn, wordVoiceActive && styles.inputMicBtnActive]}
                accessibilityLabel="Speak words"
              >
                <Ionicons
                  name={wordVoiceActive ? "mic" : "mic-outline"}
                  size={20}
                  color={wordVoiceActive ? "#FFFFFF" : "#235E50"}
                />
              </Pressable>
            </View>
            <Text style={styles.fieldHint}>
              Type or speak words. Separate multiple words with commas or new lines for bulk add.
            </Text>

            {/* Live Bulk or Single Word Preview & Picture Picker */}
            {(() => {
              const parsedWords = newWordText
                .split(/[\n,;]+/)
                .map((w) => w.trim())
                .filter((w) => w.length > 0);

              if (parsedWords.length === 0) return null;

              if (parsedWords.length > 1) {
                return (
                  <View style={styles.bulkWordsListCard}>
                    <View style={styles.bulkWordsListHeader}>
                      <Ionicons name="sparkles" size={16} color="#235E50" />
                      <Text style={styles.bulkWordsListTitle}>
                        {parsedWords.length} words to add · Auto pictures:
                      </Text>
                    </View>
                    <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                      {parsedWords.map((word, idx) => {
                        const customPic = bulkWordsImages[word] || bulkWordsImages[word.toLowerCase()];
                        const autoPic = getPictogramUrl(word);
                        const displayPic = customPic || autoPic || undefined;

                        return (
                          <View key={idx} style={styles.bulkWordListRow}>
                            <Pressable
                              onPress={() =>
                                setImagePickerTarget({
                                  type: "bulkWord",
                                  label: word,
                                  currentUri: displayPic,
                                })
                              }
                              style={styles.bulkWordRowImageWrap}
                              accessibilityLabel={`Choose picture for ${word}`}
                            >
                              {displayPic ? (
                                <SmartImage source={{ uri: displayPic }} style={styles.bulkWordRowThumb} />
                              ) : (
                                <Text style={{ fontSize: 18 }}>🔹</Text>
                              )}
                              <View style={styles.bulkWordThumbCameraIcon}>
                                <Ionicons name="camera" size={8} color="#FFFFFF" />
                              </View>
                            </Pressable>
                            <Text style={styles.bulkWordRowLabel}>{capWord(word)}</Text>
                            <Pressable
                              onPress={() =>
                                setImagePickerTarget({
                                  type: "bulkWord",
                                  label: word,
                                  currentUri: displayPic,
                                })
                              }
                              style={[styles.bulkRowPickImgBtn, customPic ? styles.bulkRowPickImgBtnActive : null]}
                            >
                              <Ionicons
                                name={customPic ? "checkmark-circle" : "image-outline"}
                                size={13}
                                color={customPic ? "#1F594A" : "#235E50"}
                              />
                              <Text style={[styles.bulkRowPickImgText, customPic ? styles.bulkRowPickImgTextActive : null]}>
                                {customPic ? "Photo set" : "Change photo"}
                              </Text>
                            </Pressable>
                          </View>
                        );
                      })}
                    </ScrollView>
                  </View>
                );
              }

              // Single Word Mode
              const singleWord = parsedWords[0];
              const effectivePic = newWordImageUri || getPictogramUrl(singleWord) || undefined;

              return (
                <>
                  {detectedVerbForms && (
                    <View style={styles.verbFormsCard}>
                      <View style={styles.verbFormsHeader}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                          <Ionicons name="sparkles" size={15} color="#235E50" />
                          <Text style={styles.verbFormsTitle}>Verb Forms (1st, s/es, 2nd, 3rd, 4th)</Text>
                        </View>
                        <Pressable
                          onPress={() => setAutoAddVerbForms(!autoAddVerbForms)}
                          style={styles.verbCheckboxRow}
                          accessibilityLabel="Toggle auto-add all 4 verb forms"
                        >
                          <Ionicons
                            name={autoAddVerbForms ? "checkbox" : "square-outline"}
                            size={18}
                            color="#235E50"
                          />
                          <Text style={styles.verbCheckboxLabel}>Auto-add 4 forms</Text>
                        </Pressable>
                      </View>

                      <View style={styles.verbGrid}>
                        <View style={styles.verbTilePreview}>
                          <Text style={styles.verbFormBadge}>1st · Base</Text>
                          <Text style={styles.verbTileWord}>{detectedVerbForms.base}</Text>
                        </View>
                        <View style={styles.verbTilePreview}>
                          <Text style={styles.verbFormBadge}>s / es Form</Text>
                          <Text style={styles.verbTileWord}>{sFormOf(detectedVerbForms.base)}</Text>
                        </View>
                        <View style={styles.verbTilePreview}>
                          <Text style={styles.verbFormBadge}>2nd · Past</Text>
                          <Text style={styles.verbTileWord}>{detectedVerbForms.past}</Text>
                        </View>
                        <View style={styles.verbTilePreview}>
                          <Text style={styles.verbFormBadge}>3rd · Participle</Text>
                          <Text style={styles.verbTileWord}>{detectedVerbForms.participle}</Text>
                        </View>
                        <View style={styles.verbTilePreview}>
                          <Text style={styles.verbFormBadge}>4th · Continuous</Text>
                          <Text style={styles.verbTileWord}>{detectedVerbForms.continuous}</Text>
                        </View>
                      </View>
                      <Text style={styles.verbHintText}>
                        {autoAddVerbForms
                          ? "✨ All 5 forms will automatically be added as individual shelf tiles."
                          : "Only this single word will be added."}
                      </Text>
                    </View>
                  )}

                  {/* Picture Selection for Single Word */}
                  <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Picture (3 Options)</Text>
                  <View style={styles.imagePickerRow}>
                    {effectivePic ? (
                      <View style={styles.imagePreviewBox}>
                        <SmartImage source={{ uri: effectivePic }} style={styles.imagePreviewThumb} />
                        <Pressable
                          onPress={() => setNewWordImageUri(undefined)}
                          style={styles.imagePreviewRemove}
                          hitSlop={6}
                          accessibilityLabel="Remove image"
                        >
                          <Ionicons name="close" size={12} color="#ffffff" />
                        </Pressable>
                      </View>
                    ) : (
                      <View style={styles.imagePlaceholderBox}>
                        <Ionicons name="image-outline" size={24} color="#8A9590" />
                      </View>
                    )}
                    <View style={{ flex: 1, gap: 3 }}>
                      <Pressable
                        onPress={() =>
                          setImagePickerTarget({
                            type: "word",
                            label: newWordText || "Word",
                            currentUri: effectivePic,
                          })
                        }
                        style={styles.pickImageBtn}
                      >
                        <Ionicons name="sparkles" size={14} color="#ffffff" />
                        <Text style={styles.pickImageBtnText}>
                          {effectivePic ? "Change Picture" : "Choose Picture"}
                        </Text>
                      </Pressable>
                      <Text style={styles.imagePickerHint}>
                        1. Gallery • 2. App Library • 3. Chrome Search
                      </Text>
                    </View>
                  </View>
                </>
              );
            })()}

            {/* Tile color: Only show when words are typed! */}
            {newWordText.trim().length > 0 && (
              <>
                <Text style={[styles.fieldLabel, { marginTop: 16 }]}>Tile color</Text>
                <View style={styles.colorSwatchesRow}>
                  {PASTEL_PALETTE.map((c) => {
                    const isSelected = newWordColor === c;
                    return (
                      <Pressable
                        key={c}
                        onPress={() => setNewWordColor(c)}
                        style={[
                          styles.colorSwatch,
                          { backgroundColor: c },
                          isSelected && styles.colorSwatchSelected,
                        ]}
                      />
                    );
                  })}
                </View>
              </>
            )}

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  stopListening();
                  setWordVoiceActive(false);
                  setAddWordOpen(false);
                  setNewWordImageUri(undefined);
                }}
                style={styles.cancelTextBtn}
              >
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable onPress={handleCreateWord} style={styles.actionPillBtn}>
                <Ionicons name="add" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>
                  {newWordText.split(/[\n,;]+/).filter((w) => w.trim()).length > 1
                    ? `Add ${newWordText.split(/[\n,;]+/).filter((w) => w.trim()).length} words`
                    : "Add word"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 3: New Shelf */}
      <Modal
        visible={newShelfOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          stopListening();
          setShelfVoiceActive(false);
          setNewShelfOpen(false);
          setNewShelfImageUri(undefined);
          setBulkShelvesImages({});
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New shelf</Text>
              <Pressable
                onPress={() => {
                  stopListening();
                  setShelfVoiceActive(false);
                  setNewShelfOpen(false);
                  setNewShelfImageUri(undefined);
                  setBulkShelvesImages({});
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            <Text style={styles.fieldLabel}>Shelf name(s)</Text>
            <View style={[styles.inputWithMicRow, shelfVoiceActive && styles.inputWithMicRowListening]}>
              <TextInput
                value={newShelfName}
                onChangeText={setNewShelfName}
                placeholder={shelfVoiceActive ? "Listening... Speak shelf names" : "e.g. Daily Routine, School, Emotions, Food"}
                placeholderTextColor={shelfVoiceActive ? "#235E50" : "#9E9E9E"}
                style={styles.inputBoxCoralWithMic}
                autoFocus={!shelfVoiceActive}
              />
              <Pressable
                onPress={toggleShelfVoice}
                style={[styles.inputMicBtn, shelfVoiceActive && styles.inputMicBtnActive]}
                accessibilityLabel="Speak shelf names"
              >
                <Ionicons
                  name={shelfVoiceActive ? "mic" : "mic-outline"}
                  size={20}
                  color={shelfVoiceActive ? "#FFFFFF" : "#235E50"}
                />
              </Pressable>
            </View>
            <Text style={styles.fieldHint}>
              Type or speak. Separate multiple shelves with commas or new lines to create in bulk.
            </Text>

            {newShelfName.trim().length > 0 && (() => {
              const parsedShelves = newShelfName
                .split(/[\n,;]+/)
                .map((n) => n.trim().replace(/[.,!?;:]+$/, "").trim())
                .filter(Boolean);

              if (parsedShelves.length === 0) return null;

              if (parsedShelves.length === 1) {
                const singleName = parsedShelves[0];
                const customImg = newShelfImageUri || bulkShelvesImages[singleName] || bulkShelvesImages[singleName.toLowerCase()];
                const autoImg = getPictogramUrl(singleName);
                const displayImg = customImg || autoImg || undefined;

                return (
                  <>
                    {/* Shelf Image Selection (1. Gallery, 2. App Library, 3. Chrome Search) */}
                    <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Shelf Picture (3 Options)</Text>
                    <View style={styles.imagePickerRow}>
                      {displayImg ? (
                        <View style={styles.imagePreviewBox}>
                          <SmartImage source={{ uri: displayImg }} style={styles.imagePreviewThumb} />
                          {customImg ? (
                            <Pressable
                              onPress={() => {
                                setNewShelfImageUri(undefined);
                                setBulkShelvesImages((prev) => {
                                  const next = { ...prev };
                                  delete next[singleName];
                                  delete next[singleName.toLowerCase()];
                                  return next;
                                });
                              }}
                              style={styles.imagePreviewRemove}
                              hitSlop={6}
                              accessibilityLabel="Remove image"
                            >
                              <Ionicons name="close" size={12} color="#ffffff" />
                            </Pressable>
                          ) : null}
                        </View>
                      ) : (
                        <View style={styles.imagePlaceholderBox}>
                          <Text style={{ fontSize: 22 }}>{newShelfIcon || "📁"}</Text>
                        </View>
                      )}
                      <View style={{ flex: 1, gap: 3 }}>
                        <Pressable
                          onPress={() =>
                            setImagePickerTarget({
                              type: "shelf",
                              label: singleName || "Shelf",
                              currentUri: displayImg,
                            })
                          }
                          style={styles.pickImageBtn}
                        >
                          <Ionicons name="sparkles" size={14} color="#ffffff" />
                          <Text style={styles.pickImageBtnText}>
                            {customImg ? "Change Custom Picture" : displayImg ? "Change Picture" : "Choose Picture"}
                          </Text>
                        </Pressable>
                        <Text style={styles.imagePickerHint}>
                          1. Gallery • 2. App Library • 3. Chrome Search
                        </Text>
                      </View>
                    </View>

                    <Text style={[styles.fieldLabel, { marginTop: 16 }]}>Shelf icon</Text>
                    <View style={styles.shelfIconsRow}>
                      {SHELF_ICONS.map((ic) => (
                        <Pressable
                          key={ic}
                          onPress={() => setNewShelfIcon(ic)}
                          style={[
                            styles.shelfIconPickBtn,
                            newShelfIcon === ic && styles.shelfIconPickBtnActive,
                          ]}
                        >
                          <Text style={{ fontSize: 18 }}>{ic}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                );
              }

              // Multiple shelves mode
              return (
                <View style={[styles.bulkWordsListCard, { marginTop: 12 }]}>
                  <View style={styles.bulkWordsListHeader}>
                    <Ionicons name="sparkles" size={16} color="#235E50" />
                    <Text style={styles.bulkWordsListTitle}>
                      {parsedShelves.length} shelves to create · Auto pictures (Tap photo to change):
                    </Text>
                  </View>
                  <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                    {parsedShelves.map((sh, idx) => {
                      const customPic = bulkShelvesImages[sh] || bulkShelvesImages[sh.toLowerCase()];
                      const autoPic = getPictogramUrl(sh);
                      const displayPic = customPic || autoPic || undefined;

                      return (
                        <View key={idx} style={styles.bulkWordListRow}>
                          <Pressable
                            onPress={() =>
                              setImagePickerTarget({
                                type: "bulkShelf",
                                label: sh,
                                currentUri: displayPic,
                              })
                            }
                            style={styles.bulkWordRowImageWrap}
                            accessibilityLabel={`Choose picture for ${sh}`}
                          >
                            {displayPic ? (
                              <SmartImage source={{ uri: displayPic }} style={styles.bulkWordRowThumb} />
                            ) : (
                              <Text style={{ fontSize: 18 }}>📁</Text>
                            )}
                            <View style={styles.bulkWordThumbCameraIcon}>
                              <Ionicons name="camera" size={8} color="#FFFFFF" />
                            </View>
                          </Pressable>
                          <Text style={styles.bulkWordRowLabel}>{capWord(sh)}</Text>
                          <Pressable
                            onPress={() =>
                              setImagePickerTarget({
                                type: "bulkShelf",
                                label: sh,
                                currentUri: displayPic,
                              })
                            }
                            style={[styles.bulkRowPickImgBtn, customPic ? styles.bulkRowPickImgBtnActive : null]}
                          >
                            <Ionicons
                              name={customPic ? "checkmark-circle" : "image-outline"}
                              size={13}
                              color={customPic ? "#1F594A" : "#235E50"}
                            />
                            <Text style={[styles.bulkRowPickImgText, customPic ? styles.bulkRowPickImgTextActive : null]}>
                              {customPic ? "Photo set" : "Change photo"}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })()}

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  stopListening();
                  setShelfVoiceActive(false);
                  setNewShelfOpen(false);
                  setNewShelfImageUri(undefined);
                  setBulkShelvesImages({});
                }}
                style={styles.cancelTextBtn}
              >
                <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
              </Pressable>
              <Pressable onPress={handleCreateShelf} style={styles.actionPillBtn}>
                <Ionicons name="add" size={16} color="#FFFFFF" />
                <Text style={styles.actionPillBtnText}>Create shelf</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* MODAL 4: Unified Bulk Creator (Words | Main Shelves | Sub-categories) */}
      <Modal
        visible={bulkModalOpen || bulkWordsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setBulkModalOpen(false);
          setBulkWordsOpen(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxWidth: 540, height: "86%", maxHeight: 660, display: "flex", flexDirection: "column" }]}>
            <View style={[styles.modalHeader, { flexShrink: 0 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={styles.bulkModalIconBadge}>
                  <Ionicons name="flash" size={18} color="#235E50" />
                </View>
                <View>
                  <Text style={styles.modalTitle}>Bulk Creator Center</Text>
                  <Text style={styles.modalSubtitle}>
                    {bulkModalTab === "words"
                      ? `Add words to: ${(modalTargetCatId && getCategory(modalTargetCatId)?.name) || targetWordsShelf?.name || "Select a category"}`
                      : bulkModalTab === "shelves"
                      ? "Create multiple main shelves and sub-categories"
                      : `Add sub-categories to ${(bulkTargetShelfId ? cats.find((c) => c.id === bulkTargetShelfId)?.name : null) || currentShelf?.name || "Shelf"}`}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => {
                  setBulkModalOpen(false);
                  setBulkWordsOpen(false);
                }}
                hitSlop={8}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#777777" />
              </Pressable>
            </View>

            {/* Segmented Control Tabs */}
            <View style={[styles.bulkSegmentRow, { flexShrink: 0 }]}>
              <Pressable
                onPress={() => setBulkModalTab("words")}
                style={[styles.bulkSegmentBtn, bulkModalTab === "words" && styles.bulkSegmentBtnActive]}
              >
                <Ionicons
                  name="chatbubbles-outline"
                  size={15}
                  color={bulkModalTab === "words" ? "#FFFFFF" : "#235E50"}
                />
                <Text
                  style={[
                    styles.bulkSegmentBtnText,
                    bulkModalTab === "words" && styles.bulkSegmentBtnTextActive,
                  ]}
                >
                  Words
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setBulkModalTab("shelves")}
                style={[styles.bulkSegmentBtn, bulkModalTab === "shelves" && styles.bulkSegmentBtnActive]}
              >
                <Ionicons
                  name="folder-outline"
                  size={15}
                  color={bulkModalTab === "shelves" ? "#FFFFFF" : "#235E50"}
                />
                <Text
                  style={[
                    styles.bulkSegmentBtnText,
                    bulkModalTab === "shelves" && styles.bulkSegmentBtnTextActive,
                  ]}
                >
                  Main Shelves
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setBulkModalTab("subcats");
                  if (!bulkTargetShelfId) {
                    setBulkTargetShelfId(currentShelf?.id || cats[0]?.id || null);
                  }
                }}
                style={[styles.bulkSegmentBtn, bulkModalTab === "subcats" && styles.bulkSegmentBtnActive]}
              >
                <Ionicons
                  name="file-tray-stacked-outline"
                  size={15}
                  color={bulkModalTab === "subcats" ? "#FFFFFF" : "#235E50"}
                />
                <Text
                  style={[
                    styles.bulkSegmentBtnText,
                    bulkModalTab === "subcats" && styles.bulkSegmentBtnTextActive,
                  ]}
                >
                  Sub-categories
                </Text>
              </Pressable>
            </View>

            {/* TAB 1: BULK WORDS */}
            {bulkModalTab === "words" && (
              <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }}>
                {/* Fixed Top Controls */}
                <View style={{ flexShrink: 0 }}>
                  {/* Step 1: Choose Main Category / Shelf */}
                  <View style={{ marginBottom: 6 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
                      <Text style={styles.fieldLabel}>1. Choose Shelf (Category)</Text>
                      <Text style={{ fontSize: 11, color: "#235E50", fontWeight: "700" }}>
                        Active: {targetWordsShelf?.icon || "📁"} {targetWordsShelf?.name || "Shelf"}
                      </Text>
                    </View>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.modalTargetRow}
                    >
                      {cats.map((c) => {
                        const isSelected = (bulkWordsShelfId || currentShelf?.id) === c.id;
                        return (
                          <Pressable
                            key={c.id}
                            onPress={() => {
                              setBulkWordsShelfId(c.id);
                              setModalTargetCatId(c.id);
                            }}
                            style={[
                              styles.modalTargetPill,
                              isSelected && styles.modalTargetPillActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.modalTargetPillText,
                                isSelected && styles.modalTargetPillTextActive,
                              ]}
                            >
                              {c.icon || "📁"} {c.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>

                  {/* Step 2: Choose Sub-category in this Shelf */}
                  <View style={{ marginBottom: 6 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
                      <Text style={styles.fieldLabel}>
                        2. Choose Sub-category in "{targetWordsShelf?.name || "Shelf"}"
                      </Text>
                      {modalTargetCatId && targetWordsSubCats.some((s) => s.id === modalTargetCatId) && (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#E7F3EE", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 }}>
                          <Ionicons name="checkmark-circle" size={11} color="#235E50" />
                          <Text style={{ fontSize: 10, color: "#235E50", fontWeight: "700" }}>
                            Target: {getCategory(modalTargetCatId)?.name}
                          </Text>
                        </View>
                      )}
                    </View>
                    {targetWordsSubCats.length > 0 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.modalTargetRow}
                      >
                        {targetWordsShelf && (
                          <Pressable
                            onPress={() => setModalTargetCatId(targetWordsShelf.id)}
                            style={[styles.modalTargetPill, (!modalTargetCatId || modalTargetCatId === targetWordsShelf.id) && styles.modalTargetPillActive]}
                          >
                            <Text style={[styles.modalTargetPillText, (!modalTargetCatId || modalTargetCatId === targetWordsShelf.id) && styles.modalTargetPillTextActive]}>
                              ★ Directly in "{targetWordsShelf.name}"
                            </Text>
                          </Pressable>
                        )}
                        {targetWordsSubCats.map((sc) => (
                          <Pressable
                            key={sc.id}
                            onPress={() => setModalTargetCatId(sc.id)}
                            style={[
                              styles.modalTargetPill,
                              modalTargetCatId === sc.id && styles.modalTargetPillActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.modalTargetPillText,
                                modalTargetCatId === sc.id && styles.modalTargetPillTextActive,
                              ]}
                            >
                              {sc.icon || "📁"} {sc.name}
                            </Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    ) : (
                      <Text style={styles.noSubCatsText}>Words go straight into "{targetWordsShelf?.name}".</Text>
                    )}
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                    <Text style={styles.fieldLabel}>Type or paste words</Text>
                    <Pressable
                      onPress={() => toggleBulkVoice("words")}
                      style={[styles.bulkVoiceMicBtn, bulkVoiceActive === "words" && styles.bulkVoiceMicBtnActive]}
                      accessibilityLabel="Speak words with microphone"
                    >
                      <Ionicons
                        name={bulkVoiceActive === "words" ? "mic" : "mic-outline"}
                        size={13}
                        color={bulkVoiceActive === "words" ? "#FFFFFF" : "#235E50"}
                      />
                      <Text style={[styles.bulkVoiceMicBtnText, bulkVoiceActive === "words" && styles.bulkVoiceMicBtnTextActive]}>
                        {bulkVoiceActive === "words" ? "Listening..." : "🎙️ Speak words"}
                      </Text>
                    </Pressable>
                  </View>
                  <TextInput
                    value={bulkWordsText}
                    onChangeText={setBulkWordsText}
                    placeholder={"e.g. apple, banana, milk, bread, eat, sleep\nor paste one word per line"}
                    placeholderTextColor="#9E9E9E"
                    style={[styles.inputBoxCoral, { height: 60, textAlignVertical: "top", paddingTop: 6 }]}
                    multiline
                  />
                  <Text style={[styles.fieldHint, { marginBottom: 4 }]}>
                    Separate words with commas, semicolons, or new lines. A picture is matched automatically.
                  </Text>
                </View>

                {/* The Scrolling List Area (ONLY this list scrolls) */}
                {parsedBulkWords.length > 0 ? (
                  <View style={{ flex: 1, minHeight: 0, marginTop: 4 }}>
                    <View style={styles.bulkPreviewHeaderRow}>
                      <Text style={styles.bulkPreviewTitle}>
                        Words ({parsedBulkWords.length} items · {totalExpectedTiles} tiles)
                      </Text>
                      <Text style={styles.bulkImageTip}>
                        Tap 🖼️ to pick custom photo
                      </Text>
                    </View>

                    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 6 }} showsVerticalScrollIndicator={true}>
                      <View style={styles.bulkItemsList}>
                        {parsedBulkWords.map((pw, i) => {
                          const vForms = generateAllVerbForms(pw);
                          const isV = !!vForms;
                          const customImg = bulkWordsImages[pw] || bulkWordsImages[pw.toLowerCase()];
                          const autoImg = getPictogramUrl(pw);
                          const displayImg = customImg || autoImg || undefined;

                          return (
                            <View key={`${pw}-${i}`} style={[styles.bulkWordItemCard, isV && styles.bulkWordItemCardVerb]}>
                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkWord",
                                    label: pw,
                                    currentUri: displayImg,
                                  })
                                }
                                style={styles.bulkWordItemThumbWrap}
                                accessibilityLabel={`Choose picture for ${pw}`}
                              >
                                {displayImg ? (
                                  <SmartImage source={{ uri: displayImg }} style={styles.bulkWordItemThumb} />
                                ) : (
                                  <Ionicons name="image-outline" size={20} color="#8A9590" />
                                )}
                                <View style={styles.bulkWordThumbBadge}>
                                  <Ionicons name="camera" size={9} color="#FFFFFF" />
                                </View>
                              </Pressable>

                              <View style={{ flex: 1 }}>
                                <Text style={styles.bulkWordItemName}>{pw}</Text>
                                <Text style={[styles.bulkWordItemType, isV ? styles.bulkWordItemTypeVerb : styles.bulkWordItemTypeNoun]}>
                                  {isV ? "✨ Verb (4 forms: base, past, participle, -ing)" : "🔹 Noun (1 single tile)"}
                                </Text>
                              </View>

                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkWord",
                                    label: pw,
                                    currentUri: displayImg,
                                  })
                                }
                                style={[styles.bulkPickImgBtn, customImg ? styles.bulkPickImgBtnActive : null]}
                              >
                                <Ionicons name={customImg ? "checkmark-circle" : "image"} size={13} color={customImg ? "#1F594A" : "#FFFFFF"} />
                                <Text style={[styles.bulkPickImgBtnText, customImg ? styles.bulkPickImgBtnTextActive : null]}>
                                  {customImg ? "Photo set" : "Picture"}
                                </Text>
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    </ScrollView>
                  </View>
                ) : (
                  <View style={[styles.bulkPicHintBox, { flex: 1, justifyContent: "center", marginVertical: 8 }]}>
                    <Ionicons name="images-outline" size={20} color="#1F594A" />
                    <Text style={styles.bulkPicHintText}>
                      Start typing words above — each one will show up here with its own picture, which you can customize from Gallery, App Library, or Chrome Search.
                    </Text>
                  </View>
                )}

                {/* Fixed Footer at the bottom */}
                <View style={[styles.modalFooter, { marginTop: "auto", paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EAE5D8", flexShrink: 0 }]}>
                  <Pressable
                    onPress={() => {
                      setBulkModalOpen(false);
                      setBulkWordsOpen(false);
                    }}
                    style={styles.cancelTextBtn}
                  >
                    <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleBulkAddWords}
                    style={[
                      styles.actionPillBtn,
                      (parsedBulkWords.length === 0 || !(modalTargetCatId || targetWordsShelf)) && { opacity: 0.5 },
                    ]}
                    disabled={parsedBulkWords.length === 0 || !(modalTargetCatId || targetWordsShelf)}
                  >
                    <Ionicons name="flash" size={16} color="#FFFFFF" />
                    <Text style={styles.actionPillBtnText}>
                      Add {parsedBulkWords.length > 0 ? `${totalExpectedTiles} tiles` : "words"}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* TAB 2: BULK MAIN SHELVES */}
            {bulkModalTab === "shelves" && (
              <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }}>
                {/* Fixed Top Controls */}
                <View style={{ flexShrink: 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                    <Text style={styles.fieldLabel}>Type or paste shelf names</Text>
                    <Pressable
                      onPress={() => toggleBulkVoice("shelves")}
                      style={[styles.bulkVoiceMicBtn, bulkVoiceActive === "shelves" && styles.bulkVoiceMicBtnActive]}
                      accessibilityLabel="Speak shelf names with microphone"
                    >
                      <Ionicons
                        name={bulkVoiceActive === "shelves" ? "mic" : "mic-outline"}
                        size={13}
                        color={bulkVoiceActive === "shelves" ? "#FFFFFF" : "#235E50"}
                      />
                      <Text style={[styles.bulkVoiceMicBtnText, bulkVoiceActive === "shelves" && styles.bulkVoiceMicBtnTextActive]}>
                        {bulkVoiceActive === "shelves" ? "Listening..." : "🎙️ Speak shelves"}
                      </Text>
                    </Pressable>
                  </View>
                  <TextInput
                    value={bulkShelvesText}
                    onChangeText={setBulkShelvesText}
                    placeholder={"e.g. Animals, Vehicles, Food, Places\nOr: Food: Breakfast, Lunch, Dinner"}
                    placeholderTextColor="#9E9E9E"
                    style={[styles.inputBoxCoral, { height: 70, textAlignVertical: "top", paddingTop: 8 }]}
                    multiline
                  />
                  <Text style={[styles.fieldHint, { marginBottom: 6 }]}>
                    Separate shelves with commas or new lines. You can also use "Category: Sub1, Sub2" syntax to create main shelves with sub-categories together!
                  </Text>

                  {/* Quick Shelf Presets */}
                  <View style={{ marginBottom: 8 }}>
                    <Text style={{ fontSize: 10, fontWeight: "700", color: "#6A7B76", marginBottom: 4, textTransform: "uppercase" }}>
                      Quick Templates (Tap to add):
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {[
                        "Food: Breakfast, Lunch, Dinner, Snacks",
                        "Places: Home, School, Park, Store",
                        "Feelings: Happy, Sad, Tired, Excited",
                        "Animals, Toys, Clothes, Vehicles",
                      ].map((tmpl) => (
                        <Pressable
                          key={tmpl}
                          onPress={() => {
                            setBulkShelvesText((prev) => (prev ? `${prev}\n${tmpl}` : tmpl));
                          }}
                          style={styles.templateChip}
                        >
                          <Text style={styles.templateChipText}>+ {tmpl}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                </View>

                {/* The Scrolling List Area (ONLY this list scrolls) */}
                {parsedBulkShelves.length > 0 ? (
                  <View style={{ flex: 1, minHeight: 0, marginTop: 4 }}>
                    <View style={styles.bulkPreviewHeaderRow}>
                      <Text style={styles.bulkPreviewTitle}>
                        Ready to create {parsedBulkShelves.length} Shelves in Bulk:
                      </Text>
                      <Text style={styles.bulkImageTip}>
                        Tap 🖼️ to pick custom photo
                      </Text>
                    </View>
                    <ScrollView
                      style={{ flex: 1 }}
                      contentContainerStyle={{ paddingBottom: 6 }}
                      showsVerticalScrollIndicator={true}
                    >
                      <View style={styles.bulkItemsList}>
                        {parsedBulkShelves.map((sh, idx) => {
                          const customImg = bulkShelvesImages[sh.name];
                          const autoImg = getPictogramUrl(sh.name);
                          const displayImg = customImg || autoImg || undefined;

                          return (
                            <View key={`${sh.name}-${idx}`} style={styles.bulkWordItemCard}>
                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkShelf",
                                    label: sh.name,
                                    currentUri: displayImg,
                                  })
                                }
                                style={styles.bulkWordItemThumbWrap}
                                accessibilityLabel={`Choose picture for ${sh.name}`}
                              >
                                {displayImg ? (
                                  <SmartImage source={{ uri: displayImg }} style={styles.bulkWordItemThumb} />
                                ) : (
                                  <Text style={{ fontSize: 20 }}>{sh.icon}</Text>
                                )}
                                <View style={styles.bulkWordThumbBadge}>
                                  <Ionicons name="camera" size={9} color="#FFFFFF" />
                                </View>
                              </Pressable>

                              <View style={{ flex: 1 }}>
                                <Text style={styles.bulkWordItemName}>{sh.name}</Text>
                                {sh.subcats.length > 0 ? (
                                  <Text style={styles.bulkShelfSubList}>
                                    Includes {sh.subcats.length} sub-categories: {sh.subcats.join(", ")}
                                  </Text>
                                ) : (
                                  <Text style={styles.bulkShelfSubListEmpty}>
                                    Main shelf (ready to hold words or sub-categories)
                                  </Text>
                                )}
                              </View>

                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkShelf",
                                    label: sh.name,
                                    currentUri: displayImg,
                                  })
                                }
                                style={[styles.bulkPickImgBtn, customImg ? styles.bulkPickImgBtnActive : null]}
                              >
                                <Ionicons
                                  name={customImg ? "checkmark-circle" : "image"}
                                  size={13}
                                  color={customImg ? "#1F594A" : "#FFFFFF"}
                                />
                                <Text style={[styles.bulkPickImgBtnText, customImg ? styles.bulkPickImgBtnTextActive : null]}>
                                  {customImg ? "Photo set" : "Picture"}
                                </Text>
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    </ScrollView>
                  </View>
                ) : (
                  <View style={[styles.bulkPicHintBox, { flex: 1, justifyContent: "center", marginVertical: 8 }]}>
                    <Ionicons name="folder-outline" size={20} color="#1F594A" />
                    <Text style={styles.bulkPicHintText}>
                      Type shelf names above. Icons and pictures are automatically detected for each shelf!
                    </Text>
                  </View>
                )}

                {/* Fixed Footer at the bottom */}
                <View style={[styles.modalFooter, { marginTop: "auto", paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EAE5D8", flexShrink: 0 }]}>
                  <Pressable
                    onPress={() => {
                      setBulkModalOpen(false);
                      setBulkWordsOpen(false);
                    }}
                    style={styles.cancelTextBtn}
                  >
                    <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleCreateBulkShelves}
                    style={[styles.actionPillBtn, parsedBulkShelves.length === 0 && { opacity: 0.5 }]}
                    disabled={parsedBulkShelves.length === 0}
                  >
                    <Ionicons name="folder-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.actionPillBtnText}>
                      Create {parsedBulkShelves.length > 0 ? `${parsedBulkShelves.length} Shelves` : "Shelves"}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* TAB 3: BULK SUB-CATEGORIES */}
            {bulkModalTab === "subcats" && (
              <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }}>
                {/* Fixed Top Controls */}
                <View style={{ flexShrink: 0 }}>
                  <Text style={styles.fieldLabel}>Choose Parent Shelf</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={[styles.modalTargetRow, { marginBottom: 6 }]}
                  >
                    {cats.map((c) => {
                      const isSelected = (bulkTargetShelfId || currentShelf?.id) === c.id;
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => setBulkTargetShelfId(c.id)}
                          style={[
                            styles.modalTargetPill,
                            isSelected && styles.modalTargetPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.modalTargetPillText,
                              isSelected && styles.modalTargetPillTextActive,
                            ]}
                          >
                            {c.icon || "📁"} {c.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4, marginBottom: 4 }}>
                    <Text style={styles.fieldLabel}>Type or paste sub-categories</Text>
                    <Pressable
                      onPress={() => toggleBulkVoice("subcats")}
                      style={[styles.bulkVoiceMicBtn, bulkVoiceActive === "subcats" && styles.bulkVoiceMicBtnActive]}
                      accessibilityLabel="Speak sub-categories with microphone"
                    >
                      <Ionicons
                        name={bulkVoiceActive === "subcats" ? "mic" : "mic-outline"}
                        size={13}
                        color={bulkVoiceActive === "subcats" ? "#FFFFFF" : "#235E50"}
                      />
                      <Text style={[styles.bulkVoiceMicBtnText, bulkVoiceActive === "subcats" && styles.bulkVoiceMicBtnTextActive]}>
                        {bulkVoiceActive === "subcats" ? "Listening..." : "🎙️ Speak sub-categories"}
                      </Text>
                    </Pressable>
                  </View>
                  <TextInput
                    value={bulkSubCatsText}
                    onChangeText={setBulkSubCatsText}
                    placeholder={"e.g. Breakfast, Lunch, Dinner, Snack, Drinks\nor one sub-category per line"}
                    placeholderTextColor="#9E9E9E"
                    style={[styles.inputBoxCoral, { height: 70, textAlignVertical: "top", paddingTop: 8 }]}
                    multiline
                  />
                  <Text style={[styles.fieldHint, { marginBottom: 6 }]}>
                    Separate sub-categories with commas or new lines. They will all be added under the chosen parent shelf with matching icons & colors.
                  </Text>

                  {/* Quick Sub-category Presets */}
                  <View style={{ marginBottom: 8 }}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {[
                        "Breakfast, Lunch, Dinner, Snacks",
                        "Drinks, Desserts, Fruit, Veggies",
                        "Morning Routine, Evening Routine",
                        "Indoor, Outdoor, School, Park",
                      ].map((tmpl) => (
                        <Pressable
                          key={tmpl}
                          onPress={() => {
                            setBulkSubCatsText((prev) => (prev ? `${prev}\n${tmpl}` : tmpl));
                          }}
                          style={styles.templateChip}
                        >
                          <Text style={styles.templateChipText}>+ {tmpl}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                </View>

                {/* The Scrolling List Area (ONLY this list scrolls) */}
                {parsedBulkSubCats.length > 0 ? (
                  <View style={{ flex: 1, minHeight: 0, marginTop: 4 }}>
                    <View style={styles.bulkPreviewHeaderRow}>
                      <Text style={styles.bulkPreviewTitle}>
                        Ready to add {parsedBulkSubCats.length} Sub-categories in Bulk:
                      </Text>
                      <Text style={styles.bulkImageTip}>
                        Tap 🖼️ to pick custom photo
                      </Text>
                    </View>
                    <ScrollView
                      style={{ flex: 1 }}
                      contentContainerStyle={{ paddingBottom: 6 }}
                      showsVerticalScrollIndicator={true}
                    >
                      <View style={styles.bulkItemsList}>
                        {parsedBulkSubCats.map((sc, idx) => {
                          const customImg = bulkSubCatsImages[sc];
                          const autoImg = getPictogramUrl(sc);
                          const displayImg = customImg || autoImg || undefined;
                          const icon = getCategoryIconForName(sc);
                          const parentShelf = (bulkTargetShelfId ? cats.find((c) => c.id === bulkTargetShelfId) : null) || currentShelf;

                          return (
                            <View key={`${sc}-${idx}`} style={styles.bulkWordItemCard}>
                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkSubCat",
                                    label: sc,
                                    currentUri: displayImg,
                                  })
                                }
                                style={styles.bulkWordItemThumbWrap}
                                accessibilityLabel={`Choose picture for ${sc}`}
                              >
                                {displayImg ? (
                                  <SmartImage source={{ uri: displayImg }} style={styles.bulkWordItemThumb} />
                                ) : (
                                  <Text style={{ fontSize: 20 }}>{icon}</Text>
                                )}
                                <View style={styles.bulkWordThumbBadge}>
                                  <Ionicons name="camera" size={9} color="#FFFFFF" />
                                </View>
                              </Pressable>

                              <View style={{ flex: 1 }}>
                                <Text style={styles.bulkWordItemName}>{sc}</Text>
                                <Text style={styles.bulkShelfSubListEmpty}>
                                  Under parent shelf: {parentShelf?.name || "Shelf"}
                                </Text>
                              </View>

                              <Pressable
                                onPress={() =>
                                  setImagePickerTarget({
                                    type: "bulkSubCat",
                                    label: sc,
                                    currentUri: displayImg,
                                  })
                                }
                                style={[styles.bulkPickImgBtn, customImg ? styles.bulkPickImgBtnActive : null]}
                              >
                                <Ionicons
                                  name={customImg ? "checkmark-circle" : "image"}
                                  size={13}
                                  color={customImg ? "#1F594A" : "#FFFFFF"}
                                />
                                <Text style={[styles.bulkPickImgBtnText, customImg ? styles.bulkPickImgBtnTextActive : null]}>
                                  {customImg ? "Photo set" : "Picture"}
                                </Text>
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    </ScrollView>
                  </View>
                ) : (
                  <View style={[styles.bulkPicHintBox, { flex: 1, justifyContent: "center", marginVertical: 8 }]}>
                    <Ionicons name="file-tray-stacked-outline" size={20} color="#1F594A" />
                    <Text style={styles.bulkPicHintText}>
                      Type sub-categories above — each one will be created under the selected shelf with its own icon.
                    </Text>
                  </View>
                )}

                {/* Fixed Footer at the bottom */}
                <View style={[styles.modalFooter, { marginTop: "auto", paddingTop: 10, borderTopWidth: 1, borderTopColor: "#EAE5D8", flexShrink: 0 }]}>
                  <Pressable
                    onPress={() => {
                      setBulkModalOpen(false);
                      setBulkWordsOpen(false);
                    }}
                    style={styles.cancelTextBtn}
                  >
                    <Text style={styles.cancelTextBtnText}>{t("cancelBtn", lang)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleCreateBulkSubCats}
                    style={[styles.actionPillBtn, parsedBulkSubCats.length === 0 && { opacity: 0.5 }]}
                    disabled={parsedBulkSubCats.length === 0}
                  >
                    <Ionicons name="file-tray-stacked-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.actionPillBtnText}>
                      Add {parsedBulkSubCats.length > 0 ? `${parsedBulkSubCats.length} Sub-categories` : "Sub-categories"}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Universal 3-Option Image Picker Modal */}
      <UniversalImagePickerModal
        visible={imagePickerTarget !== null}
        title={
          imagePickerTarget?.type === "shelf" || imagePickerTarget?.type === "bulkShelf"
            ? `Choose Shelf Picture for "${imagePickerTarget?.label || "Shelf"}"`
            : imagePickerTarget?.type === "bulkSubCat"
            ? `Choose Picture for Sub-category "${imagePickerTarget?.label || "Sub-category"}"`
            : `Picture for "${imagePickerTarget?.label || "Word"}"`
        }
        currentImageUri={imagePickerTarget?.currentUri}
        defaultSearchTerm={imagePickerTarget?.label}
        onSelectImage={handleImageSelected}
        onRemoveImage={handleImageRemoved}
        onClose={() => setImagePickerTarget(null)}
      />

      {/* Word Editor component for deeper edits */}
      <WordEditor
        visible={editorWord !== null}
        catId={editorCatId}
        word={editorWord}
        onClose={() => setEditorWord(null)}
        onSaved={refresh}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F7F5EE",
  },
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 16,
    paddingHorizontal: 28,
    paddingTop: 16,
    paddingBottom: 16,
  },
  headerMobile: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 14,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 320,
  },
  headerLeftMobile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  headerActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
  },
  headerActionsRowMobile: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    marginTop: 0,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#EAE5D9",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  superBadge: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#4A6B62",
    marginBottom: 4,
  },
  mainTitle: {
    fontSize: 32,
    fontWeight: "800",
    color: "#1A3830",
    fontFamily: "serif",
    letterSpacing: -0.5,
    marginBottom: 4,
  },
  mainTitleMobile: {
    fontSize: 20,
    lineHeight: 26,
    marginBottom: 0,
  },
  mainSubtitle: {
    fontSize: 14,
    color: "#5C6B66",
    maxWidth: 620,
    lineHeight: 20,
  },
  mainSubtitleMobile: {
    fontSize: 12,
    lineHeight: 16,
  },
  addWordTopBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#235E50",
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
    marginTop: 4,
    shadowColor: "#235E50",
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  addWordTopBtnMobile: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 2,
  },
  addWordTopBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
  // WIDE DESKTOP/TABLET LAYOUT
  mainLayoutWide: {
    flex: 1,
    flexDirection: "row",
    paddingHorizontal: 28,
    paddingBottom: 24,
    gap: 20,
  },
  sidebarCard: {
    width: 330,
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: "#EBE5D8",
    shadowColor: "#000000",
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  sidebarHeader: {
    marginBottom: 12,
  },
  sidebarTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#1A3830",
    fontFamily: "serif",
  },
  sidebarSub: {
    fontSize: 13,
    color: "#7A8580",
    marginTop: 4,
    lineHeight: 16,
  },
  shelfSearchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: "#F6F8F7",
    borderWidth: 1,
    borderColor: "#E0E7E4",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  shelfSearchInput: {
    flex: 1,
    fontSize: 13,
    color: "#1A3830",
    padding: 0,
  },
  shelfListScroll: {
    flex: 1,
  },
  shelfList: {
    gap: 6,
    paddingVertical: 4,
  },
  shelfRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  shelfRowActive: {
    backgroundColor: "#F6EFE6",
    borderWidth: 1,
    borderColor: "#E5DACE",
  },
  shelfRowHidden: {
    opacity: 0.6,
  },
  shelfRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  shelfDot: {
    width: 9,
    height: 9,
    borderRadius: 4,
  },
  shelfIcon: {
    fontSize: 20,
  },
  shelfName: {
    fontSize: 16,
    fontWeight: "600",
    color: "#2C3E38",
    flex: 1,
  },
  shelfNameActive: {
    color: "#1A3830",
    fontWeight: "800",
  },
  textHiddenDim: {
    color: "#8A9590",
    textDecorationLine: "line-through",
  },
  hiddenTag: {
    fontSize: 10,
    color: "#A39D90",
    fontStyle: "italic",
    marginLeft: 4,
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  shelfActionBtn: {
    padding: 2,
  },
  newShelfBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#F6EFE6",
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 12,
  },
  newShelfBtnText: {
    color: "#1A3830",
    fontWeight: "700",
    fontSize: 13,
  },
  // Right Column (Words table)
  contentCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: "#EBE5D8",
    shadowColor: "#000000",
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  tableHeaderSection: {
    marginBottom: 12,
    gap: 8,
  },
  tableHeaderTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  tableHeaderSubRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 10,
  },
  tableHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 16,
    marginBottom: 8,
  },
  selectedShelfTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#1A3830",
    fontFamily: "serif",
  },
  selectedShelfMeta: {
    fontSize: 12.5,
    color: "#7A8580",
    marginTop: 2,
  },
  searchBarWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#DDD8CD",
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minWidth: 120,
    backgroundColor: "#FCFCF9",
  },
  searchInput: {
    fontSize: 13,
    color: "#1A3830",
    flex: 1,
    paddingVertical: 0,
  },
  addSubCatBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#DDD8CD",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignSelf: "flex-start",
    marginTop: 10,
    marginBottom: 16,
    backgroundColor: "#FAFAF7",
  },
  addSubCatBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1A3830",
  },
  sidebarSubCatList: {
    paddingLeft: 8,
    paddingTop: 4,
    paddingBottom: 6,
    gap: 4,
  },
  sidebarSubCatRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "transparent",
  },
  sidebarSubCatRowActive: {
    backgroundColor: "#E2EFE9",
  },
  sidebarSubCatLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flex: 1,
  },
  sidebarSubCatIndent: {
    fontSize: 12,
    color: "#8A9590",
    fontWeight: "700",
  },
  sidebarSubCatIcon: {
    fontSize: 17,
  },
  sidebarSubCatName: {
    fontSize: 15,
    fontWeight: "600",
    color: "#4A5A52",
    flex: 1,
  },
  sidebarSubCatNameActive: {
    fontWeight: "800",
    color: "#1A3830",
  },
  sidebarSubCatCount: {
    fontSize: 12,
    color: "#8A9590",
  },
  sidebarAddSubCatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 8,
    marginTop: 4,
    backgroundColor: "#F2ECE1",
  },
  sidebarAddSubCatText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#235E50",
  },
  subCatPillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 14,
  },
  subCatTabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F2EDE4",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E5DEC9",
  },
  subCatTabPillActive: {
    backgroundColor: "#235E50",
    borderColor: "#235E50",
  },
  subCatTabIcon: {
    fontSize: 13,
  },
  subCatTabPillText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#2C3E38",
  },
  subCatTabPillTextActive: {
    color: "#FFFFFF",
  },
  subCatTabCountBadge: {
    backgroundColor: "#E0D8CB",
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  subCatTabCountBadgeActive: {
    backgroundColor: "rgba(255, 255, 255, 0.25)",
  },
  subCatTabCountText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#4A5A52",
  },
  subCatTabCountTextActive: {
    color: "#FFFFFF",
  },
  subCatPillActionBtn: {
    padding: 3,
    marginLeft: 2,
  },
  modalTargetRow: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 4,
  },
  modalTargetPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F4EFE6",
    borderWidth: 1.5,
    borderColor: "#DDD7CA",
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 18,
  },
  modalTargetPillActive: {
    backgroundColor: "#E2EFE9",
    borderColor: "#235E50",
  },
  modalTargetPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#544E43",
  },
  modalTargetPillTextActive: {
    color: "#1A3830",
    fontWeight: "800",
  },
  subCatPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#F6EFE6",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  subCatPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1A3830",
  },
  subCatPillCount: {
    fontSize: 11,
    color: "#7A8580",
  },
  tableHead: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#ECE7DD",
    paddingBottom: 10,
    marginBottom: 6,
  },
  colHead: {
    fontSize: 12,
    fontWeight: "700",
    color: "#8A9590",
    letterSpacing: 0.6,
  },
  colHeadWord: {
    flex: 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  colHeadCount: {
    width: 105,
    minWidth: 105,
    alignItems: "center",
    justifyContent: "center",
  },
  colHeadDate: {
    width: 110,
    minWidth: 110,
    alignItems: "center",
    justifyContent: "center",
  },
  colHeadAction: {
    width: 116,
    minWidth: 116,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  tableBodyScroll: {
    flex: 1,
  },
  tableBody: {
    paddingBottom: 20,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#F3EFE8",
    paddingVertical: 12,
  },
  wordRowHidden: {
    opacity: 0.55,
  },
  colCell: {
    justifyContent: "center",
  },
  wordBadgeIcon: {
    width: 48,
    height: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  wordBadgeIconText: {
    fontSize: 24,
    fontWeight: "800",
  },
  wordLabelText: {
    fontSize: 17,
    fontWeight: "700",
    color: "#1A3830",
  },
  wordHiddenNote: {
    fontSize: 10,
    color: "#A39D90",
    fontStyle: "italic",
    marginTop: 2,
  },
  useCountPill: {
    backgroundColor: "#F6EFE6",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: "center",
  },
  useCountPillText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: "#2C3E38",
  },
  lastUsedDateText: {
    fontSize: 14,
    color: "#7A8580",
    textAlign: "center",
  },
  actionsCell: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
  },
  rowActionBtn: {
    padding: 5,
  },
  emptyWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 50,
  },
  emptyIcon: {
    fontSize: 38,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#1A3830",
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 13,
    color: "#7A8580",
    textAlign: "center",
    maxWidth: 320,
  },

  // MOBILE SPECIFIC STYLES
  mobileContainer: {
    flex: 1,
  },
  mobileContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 16,
  },
  mobileShelvesCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
    borderColor: "#EBE5D8",
  },
  mobileShelvesHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  mobileShelvesTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#1A3830",
    fontFamily: "serif",
  },
  mobileNewShelfSmallBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F6EFE6",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  mobileNewShelfSmallText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1A3830",
  },
  mobileShelvesRow: {
    gap: 8,
    paddingVertical: 2,
  },
  mobileShelfPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: "#FAF7F0",
    borderWidth: 1,
    borderColor: "#EFEBE1",
  },
  mobileShelfPillActive: {
    backgroundColor: "#F6EFE6",
    borderColor: "#E5DACE",
  },
  mobileShelfPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#2C3E38",
  },
  mobileShelfPillTextActive: {
    color: "#1A3830",
    fontWeight: "800",
  },
  mobileTableCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: "#EBE5D8",
  },
  mobileTableHeader: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: 10,
    marginBottom: 10,
  },
  mobileAddSubBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: "#DDD8CD",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#FAFAF7",
  },
  mobileAddSubBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1A3830",
  },
  mobileSearchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#DDD8CD",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: "#FCFCF9",
    marginBottom: 14,
  },

  // Modal Common Styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(22, 38, 33, 0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 24,
    shadowColor: "#000000",
    shadowOpacity: 0.15,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#1A3830",
    fontFamily: "serif",
  },
  modalCloseBtn: {
    padding: 4,
  },
  deleteConfirmMessage: {
    fontSize: 14,
    color: "#5C6B66",
    lineHeight: 22,
    marginBottom: 20,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "#2C3E38",
    marginBottom: 8,
  },
  inputBoxCoral: {
    borderWidth: 1.5,
    borderColor: "#E59688",
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    color: "#1A3830",
    backgroundColor: "#FFFFFF",
  },
  inputWithMicRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "#E59688",
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    paddingRight: 6,
  },
  inputWithMicRowListening: {
    borderColor: "#235E50",
    backgroundColor: "#F2F8F5",
  },
  inputBoxCoralWithMic: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    color: "#1A3830",
  },
  inputMicBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#EAF3EF",
  },
  inputMicBtnActive: {
    backgroundColor: "#235E50",
  },
  addWordSearchBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#235E50",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    flexShrink: 0,
  },
  addWordSearchBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  mobileSearchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
  },
  mobileAddWordBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#235E50",
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  mobileAddWordBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  bulkWordsPreviewBox: {
    backgroundColor: "#F0F7F4",
    borderWidth: 1,
    borderColor: "#B7D8CD",
    borderRadius: 12,
    padding: 10,
    marginTop: 10,
  },
  bulkWordsPreviewTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#235E50",
  },
  bulkWordsChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  bulkWordChip: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#235E50",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  bulkWordChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1A3830",
  },
  bulkWordsListCard: {
    backgroundColor: "#F2F8F5",
    borderWidth: 1.5,
    borderColor: "#B7D8CD",
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
  },
  bulkWordsListHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  bulkWordsListTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#235E50",
  },
  bulkWordListRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: "#E0EBE6",
    gap: 10,
  },
  bulkWordRowImageWrap: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: "#F4EEE4",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  bulkWordRowThumb: {
    width: 36,
    height: 36,
  },
  bulkWordRowLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: "#1A3830",
  },
  bulkWordRowBadge: {
    fontSize: 11,
    fontWeight: "600",
    color: "#235E50",
    backgroundColor: "#E2EFE9",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  bulkRowPickImgBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F2F8F5",
    borderWidth: 1,
    borderColor: "#B7D8CD",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  bulkRowPickImgBtnActive: {
    backgroundColor: "#E2EFE9",
    borderColor: "#235E50",
  },
  bulkRowPickImgText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#235E50",
  },
  bulkRowPickImgTextActive: {
    color: "#1F594A",
  },
  bulkWordThumbCameraIcon: {
    position: "absolute",
    bottom: -2,
    right: -2,
    backgroundColor: "#235E50",
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  colorSwatchesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 4,
  },
  colorSwatch: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  colorSwatchSelected: {
    borderWidth: 2.5,
    borderColor: "#235E50",
  },
  modalFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 14,
    marginTop: 24,
  },
  cancelTextBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cancelTextBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#1A3830",
  },
  actionPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#235E50",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
  },
  actionPillBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  shelfIconsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 4,
  },
  shelfIconPickBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#F6EFE6",
    alignItems: "center",
    justifyContent: "center",
  },
  shelfIconPickBtnActive: {
    borderWidth: 2,
    borderColor: "#235E50",
  },
  imagePickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#f7faf8",
    borderWidth: 1,
    borderColor: "#e3ebe7",
    borderRadius: 10,
    padding: 10,
  },
  imagePlaceholderBox: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: "#e8efeb",
    alignItems: "center",
    justifyContent: "center",
  },
  imagePreviewBox: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d2ded8",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  imagePreviewThumb: {
    width: 40,
    height: 40,
    borderRadius: 6,
  },
  imagePreviewRemove: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#c44545",
    alignItems: "center",
    justifyContent: "center",
  },
  pickImageBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#235E50",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  pickImageBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  imagePickerHint: {
    fontSize: 10,
    color: "#778880",
    fontWeight: "600",
  },
  // Bulk Add Word Top Button
  bulkWordTopBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#E2EFE9",
    borderWidth: 1,
    borderColor: "#B8D9CC",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    marginTop: 4,
  },
  bulkWordTopBtnMobile: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  bulkWordTopBtnText: {
    color: "#1F594A",
    fontSize: 14.5,
    fontWeight: "700",
  },
  // Verb Forms Preview Card in Add Word Modal
  verbFormsCard: {
    marginTop: 14,
    backgroundColor: "#F2F8F5",
    borderWidth: 1,
    borderColor: "#C5E2D6",
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  verbFormsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  verbFormsTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: "#1F594A",
  },
  verbCheckboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  verbCheckboxLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1F594A",
  },
  verbGrid: {
    flexDirection: "row",
    gap: 8,
  },
  verbTilePreview: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D3E7DE",
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: "center",
  },
  verbFormBadge: {
    fontSize: 9,
    fontWeight: "800",
    color: "#3F7C6B",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  verbTileWord: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1A3830",
  },
  noSubCatsBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
    flexWrap: "wrap",
  },
  noSubCatsText: {
    fontSize: 12,
    color: "#92400E",
    fontWeight: "500",
    flex: 1,
  },
  quickCreateSubCatBtn: {
    backgroundColor: "#235E50",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  quickCreateSubCatBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  bulkVoiceMicBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#E2EFE9",
    borderWidth: 1,
    borderColor: "#A9D5C3",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  bulkVoiceMicBtnActive: {
    backgroundColor: "#C44545",
    borderColor: "#C44545",
  },
  bulkVoiceMicBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#1F594A",
  },
  bulkVoiceMicBtnTextActive: {
    color: "#FFFFFF",
  },
  verbHintText: {
    fontSize: 11,
    color: "#4A6B62",
    lineHeight: 15,
  },
  // Bulk Words Modal Styles
  bulkModalIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#E2EFE9",
    alignItems: "center",
    justifyContent: "center",
  },
  modalSubtitle: {
    fontSize: 12,
    color: "#7A8580",
    marginTop: 2,
  },
  fieldHint: {
    fontSize: 11,
    color: "#7A8580",
    marginTop: 6,
    lineHeight: 16,
  },
  verbCheckboxRowBulk: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 12,
    backgroundColor: "#F7FAF8",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E3EBE7",
  },
  verbSmartBannerBulk: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 12,
    backgroundColor: "#F2F8F5",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#C5E2D6",
  },
  verbSmartIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#E2EFE9",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  verbSmartTitleBulk: {
    fontSize: 13,
    fontWeight: "800",
    color: "#1F594A",
  },
  verbSmartSubBulk: {
    fontSize: 11,
    color: "#4A6B62",
    lineHeight: 15,
    marginTop: 2,
  },
  bulkPreviewArea: {
    marginTop: 12,
    gap: 6,
  },
  bulkPreviewTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#3D4F48",
  },
  bulkChipRow: {
    gap: 6,
    paddingVertical: 4,
  },
  bulkChip: {
    backgroundColor: "#EAF3EF",
    borderWidth: 1,
    borderColor: "#C5DFD3",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  bulkChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1F594A",
  },
  bulkItemsScroll: {
    maxHeight: 220,
    marginTop: 6,
  },
  bulkItemsList: {
    gap: 8,
    paddingVertical: 4,
  },
  bulkWordItemCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F7FAF8",
    borderWidth: 1,
    borderColor: "#E3EBE7",
    borderRadius: 12,
    padding: 8,
  },
  bulkWordItemCardVerb: {
    backgroundColor: "#FDFBF4",
    borderColor: "#F4E5BD",
  },
  bulkWordItemThumbWrap: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#D3E7DE",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  bulkWordItemThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
  },
  bulkWordThumbBadge: {
    position: "absolute",
    bottom: -3,
    right: -3,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#235E50",
    alignItems: "center",
    justifyContent: "center",
  },
  bulkWordItemName: {
    fontSize: 14,
    fontWeight: "700",
    color: "#1A3830",
  },
  bulkWordItemType: {
    fontSize: 11,
    marginTop: 2,
  },
  bulkWordItemTypeNoun: {
    color: "#4A6B62",
  },
  bulkWordItemTypeVerb: {
    color: "#8C5E0A",
    fontWeight: "600",
  },
  bulkPickImgBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#235E50",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  bulkPickImgBtnActive: {
    backgroundColor: "#E2EFE9",
    borderWidth: 1,
    borderColor: "#A9D5C3",
  },
  bulkPickImgBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  bulkPickImgBtnTextActive: {
    color: "#1F594A",
    fontSize: 11,
    fontWeight: "700",
  },
  bulkImageTip: {
    fontSize: 11,
    color: "#5C6B66",
    fontStyle: "italic",
  },
  bulkPicHintBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: "#EAF5F1",
    borderRadius: 12,
    padding: 12,
    marginTop: 14,
  },
  bulkPicHintText: {
    flex: 1,
    fontSize: 12.5,
    color: "#1F594A",
    lineHeight: 18,
  },
  bulkPreviewHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  editCategoryTopPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#E2EFE9",
    borderWidth: 1,
    borderColor: "#A9D5C3",
  },
  editCategoryTopPillText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#235E50",
  },
  mobileEditCategoryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F6EFE6",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E5DACE",
  },
  mobileEditCategoryBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1A3830",
  },
  editCatIconWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  editCatCustomIconInput: {
    width: 48,
    height: 40,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "#EBE5D8",
    borderRadius: 12,
    fontSize: 20,
    textAlign: "center",
  },
  editCatIconRow: {
    flexDirection: "row",
    gap: 6,
    paddingVertical: 2,
  },
  editCatIconChip: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#F7F5EE",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#EBE5D8",
  },
  editCatIconChipActive: {
    backgroundColor: "#D5E8DF",
    borderColor: "#235E50",
    borderWidth: 1.5,
  },
  editCatIconText: {
    fontSize: 18,
  },
  editCatPicRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 4,
  },
  editCatPicPreviewWrap: {
    position: "relative",
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: "#F7F5EE",
    borderWidth: 1,
    borderColor: "#EBE5D8",
    alignItems: "center",
    justifyContent: "center",
  },
  editCatPicPreview: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  editCatPicRemoveBtn: {
    position: "absolute",
    top: -6,
    right: -6,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
  },
  editCatPicEmptyWrap: {
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: "#F7F5EE",
    borderWidth: 1,
    borderColor: "#EBE5D8",
    alignItems: "center",
    justifyContent: "center",
  },
  editCatPickPicBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#E2EFE9",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#A9D5C3",
  },
  editCatPickPicBtnText: {
    color: "#235E50",
    fontSize: 12.5,
    fontWeight: "700",
  },
  voiceAddTopBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#E2EFE9",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    marginTop: 4,
    borderWidth: 1,
    borderColor: "#A9D5C3",
  },
  voiceAddTopBtnMobile: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  voiceAddTopBtnText: {
    color: "#235E50",
    fontSize: 14.5,
    fontWeight: "700",
  },
  voiceModalIconBubble: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#E2EFE9",
    alignItems: "center",
    justifyContent: "center",
  },
  modalSubHeader: {
    fontSize: 12,
    color: "#7A8580",
    marginTop: 1,
  },
  voiceMicLiveBox: {
    alignItems: "center",
    backgroundColor: "#F7F5EE",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: "#EBE5D8",
    marginBottom: 8,
  },
  voiceMicLiveBoxActive: {
    backgroundColor: "#F0FDF4",
    borderColor: "#22C55E",
  },
  voiceMicCircleBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "#235E50",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#235E50",
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
    marginBottom: 10,
  },
  voiceMicCircleBtnActive: {
    backgroundColor: "#16A34A",
    transform: [{ scale: 1.05 }],
  },
  voiceMicStatusText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#1A3830",
    marginBottom: 4,
  },
  voiceExampleHint: {
    fontSize: 11.5,
    color: "#7A8580",
    fontStyle: "italic",
    textAlign: "center",
    marginBottom: 10,
  },
  voiceTypedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    width: "100%",
    marginTop: 10,
  },
  voiceTypedInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: "#B8D9CC",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: "#FFFFFF",
    color: "#1A3830",
  },
  voiceTypedBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#235E50",
    alignItems: "center",
    justifyContent: "center",
  },
  voiceTranscriptWrap: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#EBE5D8",
  },
  voiceTranscriptLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    color: "#8A9590",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  voiceTranscriptText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#1F594A",
    fontStyle: "italic",
  },
  voiceTypeRow: {
    flexDirection: "row",
    gap: 8,
  },
  voiceTypePill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "#F7F5EE",
    borderWidth: 1,
    borderColor: "#EBE5D8",
  },
  voiceTypePillActive: {
    backgroundColor: "#235E50",
    borderColor: "#235E50",
  },
  voiceTypePillText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#235E50",
  },
  voiceTypePillTextActive: {
    color: "#FFFFFF",
  },
  voiceSmartFilterBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: "#EAF5F1",
    borderRadius: 12,
    padding: 10,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#A9D5C3",
  },
  voiceSmartFilterTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: "#1F594A",
    marginBottom: 2,
  },
  voiceSmartFilterSub: {
    fontSize: 11,
    color: "#4A6B62",
    lineHeight: 15,
  },
  voiceBulkItemsBox: {
    backgroundColor: "#F3FAF6",
    borderWidth: 1,
    borderColor: "#B2D8CA",
    borderRadius: 12,
    padding: 10,
    marginTop: 12,
  },
  voiceBulkItemsHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  voiceBulkItemsTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1F594A",
  },
  voiceBulkChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  voiceBulkChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CCDCD5",
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  voiceBulkChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1A3830",
  },
  bulkSegmentRow: {
    flexDirection: "row",
    backgroundColor: "#EAE6DB",
    borderRadius: 12,
    padding: 3,
    marginBottom: 14,
    gap: 4,
  },
  bulkSegmentBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 9,
  },
  bulkSegmentBtnActive: {
    backgroundColor: "#235E50",
  },
  bulkSegmentBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#235E50",
  },
  bulkSegmentBtnTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  templateChip: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CCDCD5",
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  templateChipText: {
    fontSize: 12,
    color: "#1F594A",
    fontWeight: "600",
  },
  bulkShelfPreviewCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E4DFD3",
    borderRadius: 10,
    padding: 10,
  },
  bulkShelfPreviewName: {
    fontSize: 14,
    fontWeight: "700",
    color: "#1A3830",
  },
  bulkShelfSubList: {
    fontSize: 12,
    color: "#235E50",
    marginTop: 2,
  },
  bulkShelfSubListEmpty: {
    fontSize: 12,
    color: "#777777",
    marginTop: 2,
  },
  newShelfBulkBtn: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CCDCD5",
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: "center",
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  newShelfBulkBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#235E50",
  },
  sidebarAddSubCatBulkBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: "#EAE5DA",
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  sidebarAddSubCatBulkText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#235E50",
  },
  mobileBulkSmallBtn: {
    backgroundColor: "#E5F2ED",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  mobileBulkSmallText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1F594A",
  },
  // Sort order toggle controls
  sortToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F0EFEB",
    borderRadius: 10,
    padding: 3,
    gap: 4,
    flexShrink: 0,
  },
  sortBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  sortBtnActive: {
    backgroundColor: "#235E50",
  },
  sortBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#4A6B62",
  },
  sortBtnTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  sortToggleRowMobile: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F0EFEB",
    borderRadius: 10,
    padding: 3,
    marginBottom: 8,
    gap: 4,
  },
  sortBtnMobile: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 6,
    borderRadius: 8,
  },
  sortBtnActiveMobile: {
    backgroundColor: "#235E50",
  },
  sortBtnTextMobile: {
    fontSize: 11,
    fontWeight: "600",
    color: "#4A6B62",
  },
  sortBtnTextActiveMobile: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  voiceSortToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F3EC",
    borderRadius: 12,
    padding: 6,
    marginTop: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: "#E2DDD0",
  },
  voiceSortToggleLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#235E50",
    marginLeft: 4,
    marginRight: 2,
  },
  voiceSortBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DCD7CA",
  },
  voiceSortBtnActive: {
    backgroundColor: "#235E50",
    borderColor: "#235E50",
  },
  voiceSortBtnText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#235E50",
  },
  voiceSortBtnTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
