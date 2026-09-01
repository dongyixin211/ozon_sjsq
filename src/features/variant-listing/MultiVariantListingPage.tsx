import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, RefreshCw, Save, Trash2, Upload } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import type {
  AppSettings,
  MultiVariantPreflightResult,
  Shop,
  TemplateSummary,
  VariantDefinition,
  VariantListingTemplatePayload,
} from "@shared/types";
import { api } from "../../lib/api";
import { PathInput } from "../../lib/PathInput";
import {
  browserLocalImageUrl,
  defaultVariantDefinition,
  loadMultiVariantPaths,
  MULTI_VARIANT_TEMPLATE_KIND,
  parseVariantTemplatePayload,
  saveMultiVariantPaths,
  templateAttributeOptions,
  guessTemplateAttributeId,
} from "./variantListingUtils";

type Props = {
  shops: Shop[];
  settings: AppSettings;
  onChanged: () => Promise<void> | void;
};

type Draft = VariantListingTemplatePayload & { id?: string; name: string };

const emptyDraft = (shopId = ""): Draft => ({
  name: "",
  sourceShopId: shopId,
  categoryId: 0,
  typeId: 0,
  templateOfferId: "",
  templateProductPayload: {},
  mergeAttributeId: 0,
  mergeValuePrefix: "4#",
  sizeAttributeId: 0,
  lengthAttributeId: 0,
  widthAttributeId: 0,
  baseTitleSizeText: "",
  priceMode: "fixed",
  variants: [defaultVariantDefinition(1)],
});

function firstItem(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const result = record.result;
  if (Array.isArray(result)) return ((result[0] ?? {}) as Record<string, unknown>);
  if (result && typeof result === "object" && Array.isArray((result as { items?: unknown[] }).items)) {
    return (((result as { items: unknown[] }).items[0] ?? {}) as Record<string, unknown>);
  }
  if (Array.isArray(record.items)) return ((record.items[0] ?? {}) as Record<string, unknown>);
  return record;
}

function resultItems(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== "object") return [];
  const result = (value as { result?: unknown }).result;
  return Array.isArray(result) ? result.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
}

function enrichAttributeNames(attributes: unknown, definitions: unknown): unknown[] {
  if (!Array.isArray(attributes)) return [];
  const names = new Map(resultItems(definitions).map((item) => [Number(item.id), item.name]));
  return attributes.map((item) => {
    if (!item || typeof item !== "object") return item;
    const record = item as Record<string, unknown>;
    const name = names.get(Number(record.id));
    return typeof name === "string" && name.trim() ? { ...record, name } : record;
  });
}

export function MultiVariantListingPage({ shops, settings, onChanged }: Props) {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(shops[0]?.id ?? ""));
  const [selectedId, setSelectedId] = useState("");
  const [shopId, setShopId] = useState(shops[0]?.id ?? "");
  const [excelPath, setExcelPath] = useState(() => loadMultiVariantPaths({ excelPath: settings.uploadExcelPath ?? "", imageRoot: settings.defaultOutputRoot ?? "" }).excelPath);
  const [imageRoot, setImageRoot] = useState(() => loadMultiVariantPaths({ excelPath: settings.uploadExcelPath ?? "", imageRoot: settings.defaultOutputRoot ?? "" }).imageRoot);
  const [preview, setPreview] = useState<MultiVariantPreflightResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const reload = async () => setTemplates(await api.listTemplates(MULTI_VARIANT_TEMPLATE_KIND));
  useEffect(() => {
    reload().catch((error) => setMessage(String(error)));
  }, []);
  useEffect(() => {
    saveMultiVariantPaths({ excelPath, imageRoot });
  }, [excelPath, imageRoot]);

  const validGroups = useMemo(() => preview?.groups.filter((group) => group.valid) ?? [], [preview]);
  const selectedShop = shops.find((shop) => shop.id === shopId);
  const attributeOptions = useMemo(() => templateAttributeOptions(draft.templateProductPayload), [draft.templateProductPayload]);
  const weightUnit = typeof (draft.templateProductPayload as { weight_unit?: unknown })?.weight_unit === "string"
    ? (draft.templateProductPayload as { weight_unit: string }).weight_unit
    : "g";

  const updateDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setPreview(null);
  };

  const updateVariant = (index: number, patch: Partial<VariantDefinition>) => {
    setDraft((current) => ({
      ...current,
      variants: current.variants.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
    }));
    setPreview(null);
  };

  const loadTemplate = (template: TemplateSummary) => {
    try {
      const payload = parseVariantTemplatePayload(template.payload);
      setDraft({ ...payload, id: template.id, name: template.name });
      setSelectedId(template.id);
      setShopId(payload.sourceShopId);
      setPreview(null);
      setMessage(`已载入模板：${template.name}`);
    } catch (error) {
      setMessage(`模板格式无效：${String(error)}`);
    }
  };

  const readOnlineTemplate = async () => {
    if (!shopId || !draft.templateOfferId.trim()) throw new Error("请选择店铺并填写模板商品货号");
    const [info, attrs, description] = await Promise.all([
      api.getProductInfo(shopId, [draft.templateOfferId.trim()]),
      api.getProductAttributes(shopId, [draft.templateOfferId.trim()]),
      api.getProductDescription(shopId, draft.templateOfferId.trim()),
    ]);
    const product = firstItem(info);
    const attributes = firstItem(attrs);
    const descriptionItem = firstItem(description);
    const categoryId = Number(attributes.description_category_id ?? product.description_category_id ?? 0);
    const typeId = Number(attributes.type_id ?? product.type_id ?? 0);
    const definitions = categoryId > 0 && typeId > 0
      ? await api.getCategoryAttributes(shopId, categoryId, typeId)
      : { result: [] };
    const payload: Record<string, unknown> = {
      ...product,
      ...attributes,
      ...descriptionItem,
      attributes: enrichAttributeNames(attributes.attributes ?? product.attributes ?? [], definitions),
    };
    const options = templateAttributeOptions(payload);
    setDraft((current) => ({
      ...current,
      templateProductPayload: payload,
      categoryId: Number(payload.description_category_id ?? current.categoryId),
      typeId: Number(payload.type_id ?? current.typeId),
      mergeAttributeId: guessTemplateAttributeId(options, current.mergeAttributeId, ["型号", "model", "модель", "тип"]),
      sizeAttributeId: guessTemplateAttributeId(options, current.sizeAttributeId, ["尺寸", "大小", "size", "размер"]),
      lengthAttributeId: guessTemplateAttributeId(options, current.lengthAttributeId, ["长度", "length", "длина"]),
      widthAttributeId: guessTemplateAttributeId(options, current.widthAttributeId, ["宽度", "width", "ширина"]),
    }));
    setMessage(options.length ? "已读取模板属性，请确认四个属性用途后保存" : "模板没有返回属性，请检查模板商品和店铺");
  };

  const save = async () => {
    if (!draft.name.trim()) throw new Error("请填写模板名称");
    validateSelectedAttributes(draft, attributeOptions);
    validateVariantWeights(draft);
    const payload = parseVariantTemplatePayload(draft);
    const saved = await api.saveTemplate({
      id: draft.id,
      kind: MULTI_VARIANT_TEMPLATE_KIND,
      name: draft.name.trim(),
      payload,
    });
    setDraft({ ...payload, id: saved.id, name: saved.name });
    setSelectedId(saved.id);
    await reload();
    setMessage("变体模板已保存");
  };

  const copyTemplate = () => {
    setDraft((current) => ({ ...current, id: undefined, name: current.name ? current.name + " 副本" : "变体模板副本" }));
    setSelectedId("");
    setPreview(null);
    setMessage("已复制模板，修改后点击保存");
  };

  const deleteTemplate = async () => {
    if (!draft.id) return;
    if (!window.confirm("确定删除这个变体模板吗？")) return;
    await api.deleteTemplate(draft.id);
    setDraft(emptyDraft(shopId));
    setSelectedId("");
    await reload();
    setMessage("变体模板已删除");
  };

  const preflight = async () => {
    if (!shopId || !excelPath || !imageRoot) throw new Error("请选择店铺、Excel 和图片根目录");
    validateSelectedAttributes(draft, attributeOptions);
    validateVariantWeights(draft);
    setBusy(true);
    try {
      setPreview(await api.preflightMultiVariantUpload({
        shopId,
        excelPath,
        imageRoot,
        template: parseVariantTemplatePayload(draft),
      }));
    } finally {
      setBusy(false);
    }
  };

  const startUpload = async () => {
    if (!shopId || !excelPath || !imageRoot) throw new Error("请选择店铺、Excel 和图片根目录");
    validateSelectedAttributes(draft, attributeOptions);
    validateVariantWeights(draft);
    const { id: _id, name: _name, ...template } = draft;
    setBusy(true);
    try {
      const job = await api.startMultiVariantUpload({
        shopId,
        excelPath,
        imageRoot,
        template,
      });
      setMessage(`已开始任务：${job.id}`);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const run = (action: () => Promise<void>) => action().catch((error) => {
    setMessage(error instanceof Error ? error.message : String(error));
  });

  return (
    <div className="page-stack multi-variant-page">
      <section className="panel multi-variant-hero">
        <div className="panel-header">
          <div><span className="eyebrow">独立上架工作流</span><h2>多变体上架</h2></div>
          <span className="badge neutral">压缩图上传</span>
        </div>
        <p className="muted">先保存类目变体模板，再选择现有 Excel 和图片根目录。预检可选；直接上传时后台仍会完整校验并把错误写入任务日志。</p>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>变体模板</h2>
          <button className="secondary-button" onClick={() => { setDraft(emptyDraft(shopId)); setSelectedId(""); }}><Plus size={15} />新建模板</button>
        </div>
        <div className="chip-row">
          {templates.map((template) => (
            <button key={template.id} className={selectedId === template.id ? "active" : ""} onClick={() => loadTemplate(template)}>
              {template.name} · {Array.isArray((template.payload as { variants?: unknown[] })?.variants) ? (template.payload as { variants: unknown[] }).variants.length : 0} 个变体
            </button>
          ))}
        </div>

        <div className="form-grid">
          <label className="field"><span>模板名称</span><input value={draft.name} onChange={(event) => updateDraft("name", event.target.value)} placeholder="例如：地毯多尺寸" /></label>
          <label className="field"><span>来源店铺</span><select value={shopId} onChange={(event) => { setShopId(event.target.value); updateDraft("sourceShopId", event.target.value); }}>{shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</select></label>
          <label className="field"><span>模板商品货号</span><div className="input-with-action"><input value={draft.templateOfferId} onChange={(event) => updateDraft("templateOfferId", event.target.value)} placeholder="已上架商品 offer_id" /><button className="secondary-button" onClick={() => run(readOnlineTemplate)}><RefreshCw size={14} />读取</button></div></label>
          <label className="field"><span>基准标题尺寸</span><input value={draft.baseTitleSizeText} onChange={(event) => updateDraft("baseTitleSizeText", event.target.value)} placeholder="例如 100x150" /></label>
          <AttributeSelect label="合并属性（型号）" value={draft.mergeAttributeId} options={attributeOptions} onChange={(value) => updateDraft("mergeAttributeId", value)} />
          <label className="field"><span>合并值前缀</span><input value={draft.mergeValuePrefix} onChange={(event) => updateDraft("mergeValuePrefix", event.target.value)} /></label>
          <AttributeSelect label="尺寸属性" value={draft.sizeAttributeId} options={attributeOptions} onChange={(value) => updateDraft("sizeAttributeId", value)} />
          <AttributeSelect label="长度属性" value={draft.lengthAttributeId} options={attributeOptions} onChange={(value) => updateDraft("lengthAttributeId", value)} />
          <AttributeSelect label="宽度属性" value={draft.widthAttributeId} options={attributeOptions} onChange={(value) => updateDraft("widthAttributeId", value)} />
          <label className="field"><span>价格模式</span><select value={draft.priceMode} onChange={(event) => updateDraft("priceMode", event.target.value as Draft["priceMode"])}><option value="fixed">每个变体固定价格</option><option value="base_adjustment">在模板价格上加减</option></select></label>
        </div>

        <div className="variant-table">
          <div className="variant-table-head"><span>货号</span><span>尺寸</span><span>长</span><span>宽</span><span>重量（{weightUnit}）</span><span>价格/调整</span><span>首图</span><span>颜色样本</span><span /></div>
          {draft.variants.map((variant, index) => (
            <div className="variant-table-row" key={variant.order}>
              <strong>{index === 0 ? "原货号" : `_${index}`}</strong>
              <input value={variant.size} onChange={(event) => updateVariant(index, { size: event.target.value })} placeholder="140x240" />
              <input value={variant.length} onChange={(event) => updateVariant(index, { length: event.target.value })} />
              <input value={variant.width} onChange={(event) => updateVariant(index, { width: event.target.value })} />
              <input aria-label={`变体 ${index + 1} 重量（${weightUnit}）`} type="number" min="0.01" step="0.01" value={variant.weight} onChange={(event) => updateVariant(index, { weight: event.target.value })} />
              <input value={variant.priceValue} onChange={(event) => updateVariant(index, { priceValue: event.target.value })} />
              <input aria-label={`变体 ${index + 1} 首图第几张`} type="number" min="1" value={variant.primaryImageIndex} onChange={(event) => updateVariant(index, { primaryImageIndex: Number(event.target.value) })} />
              <input aria-label={`变体 ${index + 1} 颜色样本第几张`} type="number" min="1" value={variant.colorImageIndex} onChange={(event) => updateVariant(index, { colorImageIndex: Number(event.target.value) })} />
              <button className="icon-button" aria-label={`删除变体 ${index + 1}`} disabled={draft.variants.length === 1} onClick={() => { setDraft((current) => ({ ...current, variants: current.variants.filter((_, itemIndex) => itemIndex !== index).map((item, itemIndex) => ({ ...item, order: itemIndex + 1 })) })); setPreview(null); }}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
        <div className="toolbar">
          <button className="secondary-button" onClick={() => { const order = draft.variants.length + 1; setDraft((current) => ({ ...current, variants: [...current.variants, defaultVariantDefinition(order)] })); }}><Plus size={15} />添加变体</button>
          {draft.id ? <button className="secondary-button" onClick={copyTemplate}><Copy size={15} />复制模板</button> : null}
          {draft.id ? <button className="secondary-button danger" onClick={() => run(deleteTemplate)}><Trash2 size={15} />删除模板</button> : null}
          <button className="primary-button" onClick={() => run(save)}><Save size={15} />保存模板</button>
        </div>
        <p className="muted">图片序号按商品文件夹排序后的图片计算。首图和颜色样本可以选择不同图片；上传只使用压缩图，不上传原图。</p>
      </section>

      <section className="panel">
        <div className="panel-header"><h2>批量上传</h2><span className="badge neutral">{selectedShop?.name ?? "未选择店铺"}</span></div>
        <div className="form-grid">
          <label className="field"><span>店铺</span><select value={shopId} onChange={(event) => { setShopId(event.target.value); setPreview(null); }}>{shops.filter((shop) => !draft.sourceShopId || shop.id === draft.sourceShopId).map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</select></label>
          <label className="field"><span>上架 Excel</span><PathInput value={excelPath} onChange={(value) => { setExcelPath(value); setPreview(null); }} mode="file" placeholder="选择现有商品上架 Excel" /></label>
          <label className="field"><span>图片根目录</span><PathInput value={imageRoot} onChange={(value) => { setImageRoot(value); setPreview(null); }} mode="dir" placeholder="包含货号子文件夹的目录" /></label>
        </div>
        <div className="toolbar">
          <button className="secondary-button" disabled={busy} onClick={() => run(preflight)}><Upload size={15} />执行预检</button>
          <button className="primary-button" disabled={busy || !shopId || !excelPath || !imageRoot} onClick={() => run(startUpload)}>{busy ? <RefreshCw size={15} className="spin-icon" /> : <Upload size={15} />}确认上传 {validGroups.length ? `(${validGroups.length})` : ""}</button>
        </div>
        {preview ? (
          <div className="variant-preview">
            <div className="status-row"><strong>预检结果</strong><span className="muted">通过 {validGroups.length} / {preview.groups.length} 组</span></div>
            {preview.issues.map((issue, index) => <div key={`${issue.scope}-${index}`} className={issue.level === "error" ? "alert error" : "alert"}>{issue.message}</div>)}
            {preview.groups.map((group) => (
              <details key={group.baseOfferId} open={!group.valid} className={group.valid ? "variant-group" : "variant-group invalid"}>
                <summary>{group.baseOfferId} · {group.variants.length} 个变体 · {group.valid ? "可上传" : "需修正"}</summary>
                {group.errors.map((error) => <p className="error-text" key={error}>{error}</p>)}
                <div className="variant-preview-grid">
                  {group.variants.map((variant, index) => <div className="variant-preview-card" key={variant.offerId}><div className="variant-preview-images">{variant.primaryImagePath ? <img src={localImageSource(variant.primaryImagePath)} alt={`${variant.offerId} 首图`} /> : null}{variant.colorImagePath ? <img src={localImageSource(variant.colorImagePath)} alt={`${variant.offerId} 颜色样本`} /> : null}</div><strong>{variant.offerId}</strong><span>{variant.size} · {variant.price}</span><span>首图：第 {draft.variants[index]?.primaryImageIndex ?? 1} 张</span><span>样本：第 {draft.variants[index]?.colorImageIndex ?? 1} 张</span></div>)}
                </div>
              </details>
            ))}
          </div>
        ) : null}
      </section>
      {message ? <div className="alert">{message}</div> : null}
    </div>
  );
}

function AttributeSelect({ label, value, options, onChange }: { label: string; value: number; options: ReturnType<typeof templateAttributeOptions>; onChange: (value: number) => void }) {
  return <label className="field"><span>{label}</span><select value={value || ""} onChange={(event) => onChange(Number(event.target.value) || 0)} disabled={!options.length}>
    <option value="">{options.length ? "请选择模板属性" : "请先读取模板商品"}</option>
    {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
  </select></label>;
}

function validateSelectedAttributes(draft: Draft, options: ReturnType<typeof templateAttributeOptions>): void {
  if (!options.length) throw new Error("请先读取模板商品，获取真实属性列表");
  const available = new Set(options.map((option) => option.id));
  const fields: Array<[string, number]> = [["合并属性", draft.mergeAttributeId], ["尺寸属性", draft.sizeAttributeId], ["长度属性", draft.lengthAttributeId], ["宽度属性", draft.widthAttributeId]];
  const missing = fields.find(([, id]) => !available.has(id));
  if (missing) throw new Error(`${missing[0]}未选择有效的模板属性，请从下拉框选择`);
}

function validateVariantWeights(draft: Draft): void {
  const invalid = draft.variants.find((variant) => !variant.weight.trim() || !Number.isFinite(Number(variant.weight)) || Number(variant.weight) <= 0);
  if (invalid) throw new Error(`请填写变体 ${invalid.order} 的有效重量`);
}

function localImageSource(path: string): string {
  return "__TAURI_INTERNALS__" in window ? convertFileSrc(path) : browserLocalImageUrl(path);
}
