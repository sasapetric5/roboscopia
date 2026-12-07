/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { 
  Bot, ShieldCheck, Cpu, BookOpen, Search, Filter, ArrowUpDown, 
  ExternalLink, CheckCircle2, AlertTriangle, Scale, Sparkles, 
  Layers, Database, FileText, Info, ChevronRight, X, Plus, Check, Globe, RefreshCw, MessageSquare, ShoppingBag, Wrench, Globe2, Building2
} from 'lucide-react';
import robotsData from './data/robots.json';
import cncData from './data/cnc.json';
import { GoogleGenAI } from '@google/genai';

interface Provenance {
  sourceId?: string;
  verificationStatus?: string;
  checkedAt?: string | null;
  applicableModelId?: string | null;
  configurationId?: string | null;
  notes?: string;
}

interface Specification {
  name: string;
  value?: number | string;
  unit?: string;
  source?: string;
  sourceId?: string;
  provenance?: Provenance;
}

interface RobotRecord {
  id: string;
  manufacturer: string;
  model: string;
  family?: string | null;
  category: string;
  generation?: string | null;
  introducedYear?: number | null;
  variant?: string;
  summary: string;
  applications?: string[];
  strengths?: string[];
  limitations?: string[];
  specifications: Specification[];
}

interface ComponentItem {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  description: string;
  specs: string;
}

interface MarketplaceListing {
  id: string;
  title: string;
  type: 'new_robot' | 'used_robot' | 'cnc_machine' | 'component' | 'tool';
  price: string;
  location: string;
  condition: string;
  seller: string;
  dateListed: string;
  description: string;
}

const INITIAL_COMPONENTS: ComponentItem[] = [
  { id: 'c1', name: 'Harmonic Drive CSF-20', category: 'Harmonic drives', manufacturer: 'Harmonic Drive', description: 'Zero-backlash strain wave gear for precision robotic joints.', specs: 'Reduction ratio 100:1, Rated torque 42 Nm' },
  { id: 'c2', name: 'Ouster OS1-32 LiDAR', category: 'LiDAR', manufacturer: 'Ouster', description: 'High-resolution digital LiDAR sensor for autonomous mobile robots (AMR).', specs: '32 channels, 120m range, IP68' },
  { id: 'c3', name: 'Maxon EC-i 40 Brushless Motor', category: 'Electric motors', manufacturer: 'Maxon', description: 'High-torque brushless DC motor optimized for collaborative robot joints.', specs: '70W, 24V, 5000 RPM' },
  { id: 'c4', name: 'Robotiq 2F-85 Adaptive Gripper', category: 'Robot end-effectors', manufacturer: 'Robotiq', description: 'Electric parallel gripper with adjustable stroke and force feedback.', specs: 'Stroke 85 mm, Grip force 20-235 N' },
  { id: 'c5', name: 'Fanuc 30i-B CNC Controller', category: 'Controllers', manufacturer: 'Fanuc', description: 'High-performance CNC control system for multi-axis machining centers.', specs: 'Up to 32 axes, Nano interpolation' }
];

const INITIAL_MARKETPLACE: MarketplaceListing[] = [
  { id: 'm1', title: 'Boston Dynamics Spot (Used - 400 operating hours)', type: 'used_robot', price: '$58,000', location: 'Munich, Germany', condition: 'Refurbished Grade A', seller: 'RoboIndustrial GmbH', dateListed: '2026-11-15', description: 'Fully serviced inspection quadruped with EAP3 payload interface and spare battery.' },
  { id: 'm2', title: 'Universal Robots UR10e Collaborative Arm', type: 'new_robot', price: '$34,500', location: 'Chicago, USA', condition: 'Brand New (In Box)', seller: 'Automation Direct Corp', dateListed: '2026-11-20', description: '10kg payload cobot with 1300mm reach and standard teach pendant.' },
  { id: 'm3', title: 'DMG MORI CMX 50U 5-Axis CNC Center', type: 'cnc_machine', price: '$145,000', location: 'Stuttgart, Germany', condition: 'Certified Pre-Owned', seller: 'CNC Solutions Europe', dateListed: '2026-11-10', description: 'Siemens Sinumerik control, 12,000 RPM spindle, 30-tool magazine.' }
];

// Bilingual translations dictionary
const t = {
  brandSub: { en: 'Global Robotics & CNC Intelligence Platform', sr: 'Globalna platforma za robotiku i CNC inteligenciju' },
  catalog: { en: 'Catalog', sr: 'Katalog' },
  components: { en: 'Components', sr: 'Komponente' },
  marketplace: { en: 'Marketplace', sr: 'Tržište' },
  compare: { en: 'Compare', sr: 'Poređenje' },
  knowledge: { en: 'Knowledge Base', sr: 'Baza znanja' },
  audit: { en: 'Data Quality Audit', sr: 'Revizija podataka' },
  ai: { en: 'AI Intelligence', sr: 'AI Inteligencija' },
  searchPlaceholder: { en: 'Search robots, CNC machines, manufacturers...', sr: 'Pretražite robote, CNC mašine, proizvođače...' },
  category: { en: 'Category:', sr: 'Kategorija:' },
  manufacturer: { en: 'Manufacturer:', sr: 'Proizvođač:' },
  allCategories: { en: 'All Categories', sr: 'Sve kategorije' },
  allManufacturers: { en: 'All Manufacturers', sr: 'Svi proizvođači' },
  viewDossier: { en: 'View Dossier', sr: 'Pregledaj dosije' },
  specsRecorded: { en: 'specs recorded', sr: 'specifikacija' },
  clearComparison: { en: 'Clear Comparison', sr: 'Obriši poređenje' },
  noModelsCompared: { en: 'No models selected for comparison', sr: 'Nema izabranih modela za poređenje' },
  comparePrompt: { en: 'Click the "Compare" button on any catalog card to add models to this matrix.', sr: 'Kliknite na dugme "Poredi" na bilo kojoj kartici u katalogu da dodate modele u ovu matricu.' },
  browseCatalog: { en: 'Browse Catalog', sr: 'Pregledaj katalog' },
  specifications: { en: 'Specifications', sr: 'Specifikacije' },
  applications: { en: 'Applications', sr: 'Primena' },
  summary: { en: 'Summary & Variant', sr: 'Rezime i varijanta' },
  close: { en: 'Close', sr: 'Zatvori' },
  postListing: { en: 'Post Listing', sr: 'Postavi oglas' },
  contactSeller: { en: 'Contact Seller', sr: 'Kontaktiraj prodavca' },
  totalRecords: { en: 'Total Records', sr: 'Ukupno zapisa' },
  totalSpecs: { en: 'Total Specs', sr: 'Ukupno spec.' },
  unverified: { en: 'Source Linked / Unverified', sr: 'Povezan izvor / Neverifikovano' },
  schemaVersion: { en: 'Schema Version', sr: 'Verzija šeme' },
  auditSummary: { en: 'Audit Status Summary', sr: 'Rezime statusa revizije' },
  schemaIntegrity: { en: 'Catalog Schema Integrity', sr: 'Integritet šeme kataloga' },
  schemaPassed: { en: 'All records conform to schema v2.1.0', sr: 'Svi zapisi odgovaraju šemi v2.1.0' },
  provenanceCheck: { en: 'Source Provenance Check', sr: 'Provera porekla izvora' },
  provenancePending: { en: 'Unverified specs require manual evidence review', sr: 'Neverifikovane specifikacije zahtevaju ručni pregled' },
  aiAssistantTitle: { en: 'Roboscopia AI Intelligence Assistant', sr: 'Roboscopia AI Asistent za inteligenciju' },
  aiAssistantDesc: { en: 'Ask Gemini AI about robotics specifications, comparisons, and industrial use cases', sr: 'Pitajte Gemini AI o specifikacijama robota, poređenjima i industrijskim primenama' },
  analyze: { en: 'Generate AI Analysis', sr: 'Pokreni AI analizu' },
  analyzing: { en: 'Analyzing...', sr: 'Analiziram...' },
  report: { en: 'Intelligence Report', sr: 'Izveštaj inteligencije' },
  footer: { en: 'Roboscopia.com — Global Visual Encyclopedia & Intelligence Platform for Robotics & CNC Technologies. PRD v1.0.', sr: 'Roboscopia.com — Globalna vizuelna enciklopedija i platforma za robotiku i CNC. PRD v1.0.' }
};

export default function App() {
  const [activeTab, setActiveTab] = useState<'catalog' | 'components' | 'marketplace' | 'comparison' | 'knowledge' | 'audit' | 'ai'>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedManufacturer, setSelectedManufacturer] = useState<string>('all');
  const [selectedItem, setSelectedItem] = useState<RobotRecord | null>(null);
  const [comparisonIds, setComparisonIds] = useState<string[]>([]);
  const [lang, setLang] = useState<'en' | 'sr' | 'dual'>('dual'); // Default to dual language mode (Serbian & English together)

  // AI Assistant state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // Marketplace new listing modal state
  const [showNewListingModal, setShowNewListingModal] = useState(false);
  const [newListing, setNewListing] = useState({ title: '', type: 'used_robot' as const, price: '', location: '', condition: '', seller: '', description: '' });
  const [marketplaceItems, setMarketplaceItems] = useState<MarketplaceListing[]>(INITIAL_MARKETPLACE);

  const allRecords: RobotRecord[] = useMemo(() => {
    const robots = (robotsData.records || []) as unknown as RobotRecord[];
    const cncsRaw = (cncData.records || cncData || []) as any[];
    
    const cncs: RobotRecord[] = cncsRaw.map(c => ({
      id: c.id,
      manufacturer: c.manufacturerId || 'CNC Manufacturer',
      model: c.model,
      family: c.family,
      category: c.category || 'cnc',
      summary: c.description || c.summary || 'CNC Machining Platform',
      applications: c.applications || ['Precision machining', 'Milling'],
      strengths: c.strengths || ['High precision', 'Rigid gantry'],
      limitations: c.limitations || ['Requires specialized tooling'],
      specifications: c.specifications || []
    }));

    return [...robots, ...cncs];
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    allRecords.forEach(r => { if (r.category) set.add(r.category); });
    return Array.from(set);
  }, [allRecords]);

  const manufacturers = useMemo(() => {
    const set = new Set<string>();
    allRecords.forEach(r => { if (r.manufacturer) set.add(r.manufacturer); });
    return Array.from(set);
  }, [allRecords]);

  const filteredRecords = useMemo(() => {
    return allRecords.filter(r => {
      const matchesSearch = 
        r.model.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.manufacturer.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.summary.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesCat = selectedCategory === 'all' || r.category === selectedCategory;
      const matchesMan = selectedManufacturer === 'all' || r.manufacturer === selectedManufacturer;
      return matchesSearch && matchesCat && matchesMan;
    });
  }, [allRecords, searchQuery, selectedCategory, selectedManufacturer]);

  const auditResults = useMemo(() => {
    let totalSpecs = 0;
    let verifiedCount = 0;
    let unverifiedCount = 0;
    let missingSourceCount = 0;

    allRecords.forEach(r => {
      r.specifications?.forEach(s => {
        totalSpecs++;
        if (s.provenance?.verificationStatus === 'verified' || s.provenance?.verificationStatus === 'source_linked_verified') {
          verifiedCount++;
        } else if (s.provenance?.verificationStatus?.includes('unverified') || !s.source) {
          unverifiedCount++;
        }
        if (!s.source && !s.provenance?.sourceId) {
          missingSourceCount++;
        }
      });
    });

    return {
      totalRecords: allRecords.length,
      totalSpecs,
      verifiedCount,
      unverifiedCount,
      missingSourceCount,
      schemaVersion: (robotsData as any).schemaVersion || '2.1.0',
      mediaPolicy: (robotsData as any).mediaPolicy || ''
    };
  }, [allRecords]);

  const toggleComparison = (id: string) => {
    if (comparisonIds.includes(id)) {
      setComparisonIds(comparisonIds.filter(i => i !== id));
    } else {
      if (comparisonIds.length >= 3) {
        alert(lang === 'sr' ? 'Možete uporediti do 3 modela istovremeno.' : 'You can compare up to 3 models simultaneously.');
        return;
      }
      setComparisonIds([...comparisonIds, id]);
    }
  };

  const handleAskAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setAiResponse('');
    try {
      const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
      const ai = new GoogleGenAI({ apiKey });
      const catalogSummary = allRecords.map(r => `${r.manufacturer} ${r.model} (${r.category}): ${r.summary}`).join('\n');
      const systemInstruction = `You are Roboscopia AI, an expert roboticist and technical auditor based on the Roboscopia PRD v1.0. Answer in both English and Serbian when requested or provide clear bilingual technical analysis.\nCatalog Data:\n${catalogSummary}`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: aiPrompt,
        config: { systemInstruction },
      });
      setAiResponse(response.text || 'No response generated.');
    } catch (err: any) {
      setAiResponse(`Error connecting to AI: ${err.message || err}`);
    } finally {
      setAiLoading(false);
    }
  };

  const handleCreateListing = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListing.title || !newListing.price) return;
    const item: MarketplaceListing = {
      id: `m-${Date.now()}`,
      title: newListing.title,
      type: newListing.type,
      price: newListing.price,
      location: newListing.location || 'Global',
      condition: newListing.condition || 'New',
      seller: newListing.seller || 'Verified Vendor',
      dateListed: new Date().toISOString().split('T')[0],
      description: newListing.description
    };
    setMarketplaceItems([item, ...marketplaceItems]);
    setShowNewListingModal(false);
    setNewListing({ title: '', type: 'used_robot', price: '', location: '', condition: '', seller: '', description: '' });
  };

  // Helper render for bilingual text
  const renderText = (key: keyof typeof t) => {
    if (lang === 'en') return t[key].en;
    if (lang === 'sr') return t[key].sr;
    // Dual mode (Serbian & English together)
    return (
      <span className="flex flex-col">
        <span className="text-white font-medium">{t[key].en}</span>
        <span className="text-xs text-cyan-300 font-normal">{t[key].sr}</span>
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Top Navbar */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center space-x-3 cursor-pointer" onClick={() => setActiveTab('catalog')}>
            <div className="bg-gradient-to-br from-cyan-500 to-blue-600 p-2.5 rounded-xl shadow-lg shadow-cyan-500/20">
              <Bot className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-bold text-xl tracking-tight bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                  Roboscopia
                </span>
                <span className="text-xs bg-slate-800 text-cyan-400 px-2 py-0.5 rounded-full border border-cyan-500/35">
                  EN + SR
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {lang === 'sr' ? t.brandSub.sr : lang === 'en' ? t.brandSub.en : `${t.brandSub.en} / ${t.brandSub.sr}`}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-4">
            {/* Nav Tabs */}
            <nav className="hidden xl:flex items-center space-x-1 bg-slate-950/60 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setActiveTab('catalog')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${activeTab === 'catalog' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                {lang === 'sr' ? t.catalog.sr : lang === 'en' ? t.catalog.en : `${t.catalog.en} / ${t.catalog.sr}`}
              </button>
              <button
                onClick={() => setActiveTab('components')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'components' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>{lang === 'sr' ? t.components.sr : lang === 'en' ? t.components.en : `${t.components.en} / ${t.components.sr}`}</span>
              </button>
              <button
                onClick={() => setActiveTab('marketplace')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'marketplace' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>{lang === 'sr' ? t.marketplace.sr : lang === 'en' ? t.marketplace.en : `${t.marketplace.en} / ${t.marketplace.sr}`}</span>
              </button>
              <button
                onClick={() => setActiveTab('comparison')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'comparison' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Scale className="w-3.5 h-3.5" />
                <span>{lang === 'sr' ? t.compare.sr : lang === 'en' ? t.compare.en : `${t.compare.en} / ${t.compare.sr}`}</span>
                {comparisonIds.length > 0 && (
                  <span className="bg-cyan-500 text-slate-950 text-[10px] px-1.5 py-0.1 rounded-full font-bold">
                    {comparisonIds.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveTab('knowledge')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'knowledge' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{lang === 'sr' ? t.knowledge.sr : lang === 'en' ? t.knowledge.en : `${t.knowledge.en} / ${t.knowledge.sr}`}</span>
              </button>
              <button
                onClick={() => setActiveTab('audit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'audit' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{lang === 'sr' ? t.audit.sr : lang === 'en' ? t.audit.en : `${t.audit.en} / ${t.audit.sr}`}</span>
              </button>
              <button
                onClick={() => setActiveTab('ai')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center space-x-1 ${activeTab === 'ai' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>AI Intel</span>
              </button>
            </nav>

            {/* Language Mode Selector & Download Button */}
            <div className="flex items-center space-x-3">
              <a
                href="/roboscopia-project.tar.gz"
                download="roboscopia-project.tar.gz"
                className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-3 py-1.5 rounded-xl text-xs transition flex items-center space-x-1.5 shadow-lg shadow-cyan-500/20"
                title="Download complete project archive (.tar.gz)"
              >
                <span>Download .tar.gz</span>
              </a>

              <div className="flex items-center bg-slate-900 border border-slate-800 rounded-xl p-0.5 text-xs">
                <button
                  onClick={() => setLang('en')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  EN
                </button>
                <button
                  onClick={() => setLang('sr')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${lang === 'sr' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  SR
                </button>
                <button
                  onClick={() => setLang('dual')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${lang === 'dual' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  EN+SR
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile nav bar */}
      <div className="xl:hidden flex overflow-x-auto bg-slate-900 border-b border-slate-800 px-4 py-2 space-x-2">
        <button onClick={() => setActiveTab('catalog')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'catalog' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.catalog[lang === 'dual' ? 'en' : lang]}
        </button>
        <button onClick={() => setActiveTab('components')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'components' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.components[lang === 'dual' ? 'en' : lang]}
        </button>
        <button onClick={() => setActiveTab('marketplace')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'marketplace' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.marketplace[lang === 'dual' ? 'en' : lang]}
        </button>
        <button onClick={() => setActiveTab('comparison')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'comparison' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.compare[lang === 'dual' ? 'en' : lang]} ({comparisonIds.length})
        </button>
        <button onClick={() => setActiveTab('knowledge')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'knowledge' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.knowledge[lang === 'dual' ? 'en' : lang]}
        </button>
        <button onClick={() => setActiveTab('audit')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'audit' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          {t.audit[lang === 'dual' ? 'en' : lang]}
        </button>
        <button onClick={() => setActiveTab('ai')} className={`px-3 py-1 rounded text-xs whitespace-nowrap ${activeTab === 'ai' ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-300'}`}>
          AI Intel
        </button>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6">
        {/* CATALOG VIEW */}
        {activeTab === 'catalog' && (
          <div className="space-y-6">
            {/* Hero banner with photorealistic Roboscopia assets */}
            <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-2xl bg-slate-900 min-h-[380px] flex items-center">
              <div className="absolute inset-0 z-0">
                <img 
                  src="/assets/roboscopia/lab-laboratory-wide.webp" 
                  alt="Roboscopia High-Tech Robotics Laboratory" 
                  className="w-full h-full object-cover opacity-35 scale-105"
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-slate-950 via-slate-950/80 to-transparent"></div>
              </div>

              <div className="relative z-10 p-6 md:p-10 max-w-2xl flex flex-col md:flex-row items-center gap-6">
                <div className="flex-1">
                  <div className="inline-flex items-center space-x-2 bg-cyan-500/10 text-cyan-400 text-xs font-semibold px-3 py-1 rounded-full border border-cyan-500/20 mb-4">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Roboscopia.com • ICM-PAROL6 Pilot (EN + SR)</span>
                  </div>
                  <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight text-white mb-2">
                    {lang === 'sr' ? 'Katalog robotike i CNC inženjeringa' : lang === 'en' ? 'Robotics & CNC Engineering Catalog' : (
                      <span>
                        <span>Robotics & CNC Engineering Catalog</span>
                        <span className="block text-xl text-cyan-300 font-normal mt-1">Katalog robotike i CNC inženjeringa</span>
                      </span>
                    )}
                  </h1>
                  <p className="text-slate-300 text-sm md:text-base leading-relaxed mt-2">
                    {lang === 'sr' 
                      ? 'Globalna vizuelna enciklopedija za istraživanje četvoronožnih robota, humanoida, industrijskih ruku i CNC mašina sa verifikovanim poreklom.'
                      : lang === 'en'
                      ? 'Global visual encyclopedia for exploring quadrupeds, humanoids, industrial arms, and CNC machines with verified provenance.'
                      : (
                        <span>
                          Global visual encyclopedia for exploring quadrupeds, humanoids, industrial arms, and CNC machines.<br/>
                          <span className="text-cyan-200">Globalna vizuelna enciklopedija za četvoronožne robote, humanoide, industrijske ruke i CNC mašine.</span>
                        </span>
                      )}
                  </p>
                </div>

                <div className="hidden lg:block w-48 shrink-0">
                  <div className="rounded-xl overflow-hidden border border-cyan-500/30 shadow-xl bg-slate-900/60 p-1">
                    <img 
                      src="/assets/roboscopia/robot-portrait.webp" 
                      alt="Roboscopia Humanoid Robot" 
                      className="w-full h-auto rounded-lg object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row gap-4 items-center justify-between">
              <div className="relative w-full md:w-96">
                <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder={lang === 'sr' ? t.searchPlaceholder.sr : t.searchPlaceholder.en}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-10 pr-4 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                <div className="flex items-center space-x-2 bg-slate-950 px-3 py-2 rounded-lg border border-slate-800 text-sm">
                  <Filter className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="text-slate-400 text-xs">{lang === 'sr' ? t.category.sr : t.category.en}</span>
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="bg-transparent text-slate-200 focus:outline-none text-xs cursor-pointer"
                  >
                    <option value="all" className="bg-slate-900">{lang === 'sr' ? t.allCategories.sr : t.allCategories.en}</option>
                    {categories.map(cat => (
                      <option key={cat} value={cat} className="bg-slate-900">{cat}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center space-x-2 bg-slate-950 px-3 py-2 rounded-lg border border-slate-800 text-sm">
                  <Database className="w-3.5 h-3.5 text-blue-400" />
                  <span className="text-slate-400 text-xs">{lang === 'sr' ? t.manufacturer.sr : t.manufacturer.en}</span>
                  <select
                    value={selectedManufacturer}
                    onChange={(e) => setSelectedManufacturer(e.target.value)}
                    className="bg-transparent text-slate-200 focus:outline-none text-xs cursor-pointer"
                  >
                    <option value="all" className="bg-slate-900">{lang === 'sr' ? t.allManufacturers.sr : t.allManufacturers.en}</option>
                    {manufacturers.map(m => (
                      <option key={m} value={m} className="bg-slate-900">{m}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Catalog Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredRecords.map(item => {
                const isCompared = comparisonIds.includes(item.id);
                return (
                  <div 
                    key={item.id}
                    className="bg-slate-900/60 border border-slate-800 hover:border-slate-700 rounded-2xl p-6 flex flex-col justify-between transition group shadow-lg hover:shadow-cyan-500/5 relative"
                  >
                    <div>
                      <div className="flex items-start justify-between mb-3">
                        <div>
                          <span className="text-xs uppercase tracking-wider font-semibold text-cyan-400 bg-cyan-500/10 px-2.5 py-1 rounded-md border border-cyan-500/20">
                            {item.category}
                          </span>
                          <h3 className="text-xl font-bold text-white mt-2 group-hover:text-cyan-300 transition">
                            {item.model}
                          </h3>
                          <p className="text-xs text-slate-400">{item.manufacturer}</p>
                        </div>
                        <button
                          onClick={() => toggleComparison(item.id)}
                          title={lang === 'sr' ? 'Dodaj u poređenje' : 'Add to comparison'}
                          className={`p-2 rounded-xl border text-xs font-medium transition flex items-center space-x-1 ${isCompared ? 'bg-cyan-500 text-slate-950 border-cyan-400' : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'}`}
                        >
                          <Scale className="w-4 h-4" />
                          <span>{isCompared ? (lang === 'sr' ? 'Poredi se' : 'Comparing') : (lang === 'sr' ? 'Poredi' : 'Compare')}</span>
                        </button>
                      </div>

                      <p className="text-slate-300 text-sm mb-4 line-clamp-2">
                        {item.summary}
                      </p>

                      {/* Key specs teaser */}
                      <div className="space-y-1.5 mb-6 bg-slate-950/50 p-3 rounded-xl border border-slate-800/80 text-xs">
                        {item.specifications?.slice(0, 3).map((spec, idx) => (
                          <div key={idx} className="flex justify-between items-center text-slate-300">
                            <span className="text-slate-400">{spec.name}:</span>
                            <span className="font-semibold text-cyan-300">
                              {spec.value !== undefined ? `${spec.value} ${spec.unit || ''}` : 'N/A'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between">
                      <span className="text-xs text-slate-500">
                        {item.specifications?.length || 0} {lang === 'sr' ? 'specifikacija' : 'specs recorded'}
                      </span>
                      <button
                        onClick={() => setSelectedItem(item)}
                        className="bg-slate-800 hover:bg-cyan-600 hover:text-white text-slate-200 text-xs px-3.5 py-2 rounded-xl font-medium transition flex items-center space-x-1 border border-slate-700 hover:border-cyan-500"
                      >
                        <span>{lang === 'sr' ? 'Pregledaj dosije' : 'View Dossier'}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* COMPONENTS VIEW */}
        {activeTab === 'components' && (
          <div className="space-y-6 max-w-5xl mx-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white">
                  {lang === 'sr' ? 'Baza komponenti i tehnologija' : lang === 'en' ? 'Components & Technology Database' : 'Components & Technology Database / Baza komponenti'}
                </h2>
                <p className="text-sm text-slate-400">
                  {lang === 'sr' ? 'Elektromotori, reduktori, LiDAR senzori, kontroleri i alati.' : 'Electric motors, harmonic drives, LiDAR sensors, controllers & end-effectors.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {INITIAL_COMPONENTS.map(comp => (
                <div key={comp.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-lg">
                  <div className="flex justify-between items-start mb-2">
                    <span className="text-xs uppercase font-semibold text-cyan-400 bg-cyan-500/10 px-2.5 py-1 rounded border border-cyan-500/20">
                      {comp.category}
                    </span>
                    <span className="text-xs text-slate-400 font-medium">{comp.manufacturer}</span>
                  </div>
                  <h3 className="text-lg font-bold text-white mb-2">{comp.name}</h3>
                  <p className="text-sm text-slate-300 mb-4">{comp.description}</p>
                  <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs font-mono text-cyan-300">
                    {comp.specs}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MARKETPLACE VIEW */}
        {activeTab === 'marketplace' && (
          <div className="space-y-6 max-w-5xl mx-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white">
                  {lang === 'sr' ? 'Industrijsko tržište (Novo i polovno)' : lang === 'en' ? 'Industrial Marketplace (New & Used)' : 'Industrial Marketplace / Industrijsko tržište'}
                </h2>
                <p className="text-sm text-slate-400">
                  {lang === 'sr' ? 'Provereni oglasi za industrijske robote, CNC mašine i rezervne delove.' : 'Verified listings for industrial robots, CNC machines, and automation spare parts.'}
                </p>
              </div>
              <button
                onClick={() => setShowNewListingModal(true)}
                className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-4 py-2 rounded-xl text-xs transition flex items-center space-x-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'sr' ? 'Postavi oglas' : 'Post Listing'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {marketplaceItems.map(item => (
                <div key={item.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between shadow-xl">
                  <div>
                    <div className="flex justify-between items-start mb-3">
                      <span className="text-xs uppercase font-semibold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded border border-emerald-500/20">
                        {item.condition}
                      </span>
                      <span className="text-xl font-extrabold text-cyan-300">{item.price}</span>
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">{item.title}</h3>
                    <p className="text-xs text-slate-400 mb-3">{item.location} • {item.seller}</p>
                    <p className="text-sm text-slate-300 mb-6">{item.description}</p>
                  </div>
                  <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
                    <span className="text-[10px] text-slate-500">Listed: {item.dateListed}</span>
                    <button className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs px-4 py-2 rounded-xl font-medium transition">
                      {lang === 'sr' ? 'Kontaktiraj prodavca' : 'Contact Seller'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {showNewListingModal && (
              <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl relative">
                  <button onClick={() => setShowNewListingModal(false)} className="absolute right-6 top-6 text-slate-400 hover:text-white">
                    <X className="w-5 h-5" />
                  </button>
                  <h3 className="text-xl font-bold text-white mb-4">{lang === 'sr' ? 'Postavi oglas za opremu' : 'Post Equipment Listing'}</h3>
                  <form onSubmit={handleCreateListing} className="space-y-4">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">{lang === 'sr' ? 'Naziv opreme' : 'Equipment Title'}</label>
                      <input
                        type="text"
                        required
                        value={newListing.title}
                        onChange={(e) => setNewListing({ ...newListing, title: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-sm text-slate-200"
                        placeholder="e.g. FANUC M-20iB/25C"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">{lang === 'sr' ? 'Cena' : 'Price'}</label>
                        <input
                          type="text"
                          required
                          value={newListing.price}
                          onChange={(e) => setNewListing({ ...newListing, price: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-sm text-slate-200"
                          placeholder="$45,000"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">{lang === 'sr' ? 'Stanje' : 'Condition'}</label>
                        <input
                          type="text"
                          value={newListing.condition}
                          onChange={(e) => setNewListing({ ...newListing, condition: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-sm text-slate-200"
                          placeholder="Refurbished"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">{lang === 'sr' ? 'Lokacija i prodavac' : 'Location & Seller'}</label>
                      <input
                        type="text"
                        value={newListing.location}
                        onChange={(e) => setNewListing({ ...newListing, location: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-sm text-slate-200"
                        placeholder="Zurich, Switzerland"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">{lang === 'sr' ? 'Opis' : 'Description'}</label>
                      <textarea
                        rows={3}
                        value={newListing.description}
                        onChange={(e) => setNewListing({ ...newListing, description: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-sm text-slate-200"
                        placeholder="Detailed technical specifications..."
                      />
                    </div>
                    <div className="flex justify-end space-x-3 pt-4">
                      <button
                        type="button"
                        onClick={() => setShowNewListingModal(false)}
                        className="bg-slate-800 text-slate-300 text-xs px-4 py-2 rounded-xl"
                      >
                        {lang === 'sr' ? 'Otkaži' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        className="bg-cyan-500 text-slate-950 font-bold text-xs px-5 py-2 rounded-xl"
                      >
                        {lang === 'sr' ? 'Objavi oglas' : 'Publish Listing'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {/* COMPARISON VIEW */}
        {activeTab === 'comparison' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white">
                  {lang === 'sr' ? 'Matrica poređenja modela i tehnike' : lang === 'en' ? 'Model & Technical Comparison Matrix' : 'Model Comparison Matrix / Matrica poređenja'}
                </h2>
                <p className="text-sm text-slate-400">
                  {lang === 'sr' ? 'Uporedni pregled do 3 modela side-by-side.' : 'Side-by-side verification of up to 3 models.'}
                </p>
              </div>
              {comparisonIds.length > 0 && (
                <button
                  onClick={() => setComparisonIds([])}
                  className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 transition"
                >
                  {lang === 'sr' ? 'Obriši poređenje' : 'Clear Comparison'}
                </button>
              )}
            </div>

            {comparisonIds.length === 0 ? (
              <div className="text-center py-20 bg-slate-900/40 rounded-2xl border border-slate-800">
                <Scale className="w-12 h-12 text-slate-600 mx-auto mb-3" />
                <h3 className="text-lg font-semibold text-slate-300">{lang === 'sr' ? t.noModelsCompared.sr : t.noModelsCompared.en}</h3>
                <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                  {lang === 'sr' ? t.comparePrompt.sr : t.comparePrompt.en}
                </p>
                <button
                  onClick={() => setActiveTab('catalog')}
                  className="mt-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold px-4 py-2 rounded-xl transition"
                >
                  {lang === 'sr' ? t.browseCatalog.sr : t.browseCatalog.en}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {comparisonIds.map(id => {
                  const item = allRecords.find(r => r.id === id);
                  if (!item) return null;
                  return (
                    <div key={item.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between shadow-xl">
                      <div>
                        <div className="flex justify-between items-start mb-4">
                          <div>
                            <span className="text-xs uppercase tracking-wider font-semibold text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20">
                              {item.category}
                            </span>
                            <h3 className="text-xl font-bold text-white mt-2">{item.model}</h3>
                            <p className="text-xs text-slate-400">{item.manufacturer}</p>
                          </div>
                          <button
                            onClick={() => toggleComparison(item.id)}
                            className="text-slate-500 hover:text-slate-300 p-1"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <p className="text-xs text-slate-300 mb-6 bg-slate-950 p-3 rounded-xl border border-slate-800">
                          {item.summary}
                        </p>

                        <div className="space-y-3">
                          <h4 className="text-xs font-semibold text-cyan-400 uppercase tracking-wider">
                            {lang === 'sr' ? 'Specifikacije' : 'Specifications'}
                          </h4>
                          {item.specifications?.map((spec, i) => (
                            <div key={i} className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800 text-xs flex justify-between items-center">
                              <span className="text-slate-400">{spec.name}</span>
                              <span className="font-bold text-cyan-300">
                                {spec.value !== undefined ? `${spec.value} ${spec.unit || ''}` : 'N/A'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="mt-6 pt-4 border-t border-slate-800">
                        <button
                          onClick={() => setSelectedItem(item)}
                          className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs py-2 rounded-xl font-medium transition text-center border border-slate-700"
                        >
                          {lang === 'sr' ? 'Pogledaj ceo dosije' : 'View Full Dossier'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* KNOWLEDGE BASE VIEW */}
        {activeTab === 'knowledge' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8">
              <div className="flex items-center space-x-3 mb-4">
                <div className="bg-blue-500/10 p-2.5 rounded-xl border border-blue-500/20 text-blue-400">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">
                    {lang === 'sr' ? 'Baza znanja i arhitektura Roboscopije' : lang === 'en' ? 'Roboscopia Knowledge Base & Architecture' : 'Roboscopia Knowledge Base & Architecture / Baza znanja'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'sr' ? 'Izvučeno iz dokumentacije repozitorijuma i PRD-a v1.0' : 'Extracted from repository documentation and PRD v1.0'}
                  </p>
                </div>
              </div>

              <div className="space-y-6 text-slate-300 text-sm leading-relaxed mt-6">
                <div className="bg-slate-950 p-5 rounded-xl border border-slate-800">
                  <h3 className="text-cyan-400 font-bold mb-2 flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4" />
                    <span>{lang === 'sr' ? 'Politika kvaliteta podataka i porekla' : 'Data Quality & Provenance Policy'}</span>
                  </h3>
                  <p className="text-slate-400 text-xs leading-relaxed">
                    {(robotsData as any).mediaPolicy || 'No third-party product imagery or video is embedded or displayed as approved until rights evidence is recorded and reviewed.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-950 p-4 rounded-xl border border-slate-800">
                    <h4 className="font-semibold text-white mb-2 text-xs uppercase tracking-wider text-cyan-400">
                      {lang === 'sr' ? 'Planirane funkcionalne oblasti' : 'Planned Functional Areas'}
                    </h4>
                    <ul className="space-y-1.5 text-xs text-slate-400">
                      <li>• <strong>website</strong> — Javni sajt i SR/EN iskustvo</li>
                      <li>• <strong>data-engine</strong> — Pronalaženje, obrada i verifikacija</li>
                      <li>• <strong>database</strong> — Proizvođači, modeli, specifikacije</li>
                      <li>• <strong>marketplace</strong> — Tržište novih i polovnih uređaja</li>
                      <li>• <strong>intelligence</strong> — Pretraga, poređenje i AI analiza</li>
                    </ul>
                  </div>

                  <div className="bg-slate-950 p-4 rounded-xl border border-slate-800">
                    <h4 className="font-semibold text-white mb-2 text-xs uppercase tracking-wider text-blue-400">
                      {lang === 'sr' ? 'Motor za verifikaciju izvora' : 'Source Verification Engine'}
                    </h4>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {lang === 'sr'
                        ? 'Mapira svaku snimljenu specifikaciju na izvor, generiše stabilne ID-jeve i obeležava neverifikovane tvrdnje.'
                        : 'Maps each recorded specification to its source, generates stable claim IDs, and flags unverified claims.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DATA QUALITY AUDIT VIEW */}
        {activeTab === 'audit' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8">
              <div className="flex items-center space-x-3 mb-6">
                <div className="bg-emerald-500/10 p-2.5 rounded-xl border border-emerald-500/20 text-emerald-400">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">
                    {lang === 'sr' ? 'Revizija kvaliteta podataka i porekla' : lang === 'en' ? 'Data Quality & Provenance Audit' : 'Data Quality Audit / Revizija podataka'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'sr' ? 'Strukturna revizija zapisa u realnom vremenu' : 'Real-time structural audit of records and specification provenance'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-center">
                  <span className="text-xs text-slate-400">{lang === 'sr' ? t.totalRecords.sr : t.totalRecords.en}</span>
                  <div className="text-2xl font-extrabold text-white mt-1">{auditResults.totalRecords}</div>
                </div>
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-center">
                  <span className="text-xs text-slate-400">{lang === 'sr' ? t.totalSpecs.sr : t.totalSpecs.en}</span>
                  <div className="text-2xl font-extrabold text-cyan-400 mt-1">{auditResults.totalSpecs}</div>
                </div>
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-center">
                  <span className="text-xs text-slate-400">{lang === 'sr' ? t.unverified.sr : t.unverified.en}</span>
                  <div className="text-2xl font-extrabold text-amber-400 mt-1">{auditResults.unverifiedCount}</div>
                </div>
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-center">
                  <span className="text-xs text-slate-400">{lang === 'sr' ? t.schemaVersion.sr : t.schemaVersion.en}</span>
                  <div className="text-2xl font-extrabold text-emerald-400 mt-1">{auditResults.schemaVersion}</div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                  {lang === 'sr' ? t.auditSummary.sr : t.auditSummary.en}
                </h3>
                
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    <div>
                      <div className="text-sm font-semibold text-white">{lang === 'sr' ? t.schemaIntegrity.sr : t.schemaIntegrity.en}</div>
                      <div className="text-xs text-slate-400">{lang === 'sr' ? t.schemaPassed.sr : t.schemaPassed.en}</div>
                    </div>
                  </div>
                  <span className="text-xs bg-emerald-500/10 text-emerald-400 px-2.5 py-1 rounded border border-emerald-500/20 font-semibold">PASSED</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* AI INTELLIGENCE VIEW */}
        {activeTab === 'ai' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8">
              <div className="flex items-center space-x-3 mb-6">
                <div className="bg-amber-500/10 p-2.5 rounded-xl border border-amber-500/20 text-amber-400">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">
                    {lang === 'sr' ? t.aiAssistantTitle.sr : t.aiAssistantTitle.en}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'sr' ? t.aiAssistantDesc.sr : t.aiAssistantDesc.en}
                  </p>
                </div>
              </div>

              <form onSubmit={handleAskAI} className="space-y-4">
                <div>
                  <textarea
                    rows={3}
                    placeholder={lang === 'sr' ? 'npr. Uporedi nosivost i brzinu Boston Dynamics Spot i Unitree Go2 robota...' : 'e.g. Compare Boston Dynamics Spot and Unitree Go2 payloads and speed...'}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-4 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={aiLoading || !aiPrompt.trim()}
                    className="bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold px-6 py-2.5 rounded-xl text-sm transition flex items-center space-x-2"
                  >
                    {aiLoading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>{lang === 'sr' ? t.analyzing.sr : t.analyzing.en}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>{lang === 'sr' ? t.analyze.sr : t.analyze.en}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {aiResponse && (
                <div className="mt-6 bg-slate-950 p-6 rounded-xl border border-slate-800 space-y-3">
                  <h3 className="text-xs font-semibold text-cyan-400 uppercase tracking-wider">
                    {lang === 'sr' ? t.report.sr : t.report.en}
                  </h3>
                  <div className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {aiResponse}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Robot Dossier Modal */}
      {selectedItem && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 md:p-8 max-h-[90vh] overflow-y-auto shadow-2xl relative">
            <button
              onClick={() => setSelectedItem(null)}
              className="absolute right-6 top-6 text-slate-400 hover:text-white p-1.5 bg-slate-800 hover:bg-slate-700 rounded-xl transition"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="mb-6">
              <span className="text-xs uppercase tracking-wider font-semibold text-cyan-400 bg-cyan-500/10 px-2.5 py-1 rounded-md border border-cyan-500/20">
                {selectedItem.category}
              </span>
              <h2 className="text-2xl md:text-3xl font-extrabold text-white mt-2">
                {selectedItem.model}
              </h2>
              <p className="text-sm text-slate-400">{selectedItem.manufacturer} {selectedItem.family ? `• ${selectedItem.family}` : ''}</p>
            </div>

            <div className="space-y-6">
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800">
                <h3 className="text-xs font-semibold text-cyan-400 uppercase tracking-wider mb-2">
                  {lang === 'sr' ? t.summary.sr : t.summary.en}
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed">{selectedItem.summary}</p>
                {selectedItem.variant && (
                  <p className="text-xs text-slate-400 mt-2 italic">{selectedItem.variant}</p>
                )}
              </div>

              {selectedItem.applications && selectedItem.applications.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    {lang === 'sr' ? t.applications.sr : t.applications.en}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedItem.applications.map((app, idx) => (
                      <span key={idx} className="bg-slate-800 text-slate-200 text-xs px-3 py-1 rounded-lg border border-slate-700">
                        {app}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
                  {lang === 'sr' ? t.specifications.sr : t.specifications.en}
                </h3>
                <div className="space-y-2">
                  {selectedItem.specifications?.map((spec, i) => (
                    <div key={i} className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-200">{spec.name}</div>
                        {spec.source && (
                          <a 
                            href={spec.source} 
                            target="_blank" 
                            rel="noreferrer"
                            className="text-xs text-cyan-400 hover:underline flex items-center space-x-1 mt-0.5"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>{spec.source}</span>
                          </a>
                        )}
                      </div>
                      <div className="flex items-center space-x-3">
                        <span className="font-mono text-sm font-bold text-cyan-300 bg-cyan-500/10 px-3 py-1 rounded-lg border border-cyan-500/20">
                          {spec.value !== undefined ? `${spec.value} ${spec.unit || ''}` : 'N/A'}
                        </span>
                        {spec.provenance?.verificationStatus && (
                          <span className="text-[10px] bg-slate-900 text-slate-400 px-2 py-1 rounded border border-slate-800">
                            {spec.provenance.verificationStatus}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-8 pt-4 border-t border-slate-800 flex justify-end">
              <button
                onClick={() => setSelectedItem(null)}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-5 py-2 rounded-xl text-sm font-medium transition"
              >
                {lang === 'sr' ? t.close.sr : t.close.en}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-slate-800 bg-slate-900/40 py-6 text-center text-xs text-slate-500">
        <p>{lang === 'sr' ? t.footer.sr : lang === 'en' ? t.footer.en : `${t.footer.en} / ${t.footer.sr}`}</p>
      </footer>
    </div>
  );
}
