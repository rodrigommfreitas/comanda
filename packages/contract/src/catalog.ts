import { Type } from 'typebox';
import { Uuid } from './common.ts';

/** Money always in whole cents, VAT included. */
export const Cents = Type.Integer({ minimum: 0, maximum: 1_000_000 });

/** The 14 allergens that must be declared in the EU (Regulation 1169/2011, annex II). */
export const Allergen = Type.Union([
  Type.Literal('gluten'),
  Type.Literal('crustaceans'),
  Type.Literal('eggs'),
  Type.Literal('fish'),
  Type.Literal('peanuts'),
  Type.Literal('soybeans'),
  Type.Literal('milk'),
  Type.Literal('nuts'),
  Type.Literal('celery'),
  Type.Literal('mustard'),
  Type.Literal('sesame'),
  Type.Literal('sulphites'),
  Type.Literal('lupin'),
  Type.Literal('molluscs'),
]);
export type Allergen = Type.Static<typeof Allergen>;

/**
 * How the kitchen produces the item (plan, §5): made to order creates a ticket at a station;
 * ready stock and no kitchen only show up at assembly.
 */
export const ProductionMode = Type.Union([
  Type.Literal('made_to_order'),
  Type.Literal('ready_stock'),
  Type.Literal('no_kitchen'),
]);
export type ProductionMode = Type.Static<typeof ProductionMode>;

const Name = Type.String({ minLength: 1, maxLength: 100 });
const SortOrder = Type.Integer({ minimum: 0, maximum: 100_000 });

// ------------------------------------------------------------------ parameters

export const CategoryParams = Type.Object(
  { oid: Uuid, cid: Uuid },
  { additionalProperties: false },
);
export const StationTypeParams = Type.Object(
  { oid: Uuid, id: Uuid },
  { additionalProperties: false },
);
export const PriceListParams = Type.Object(
  { oid: Uuid, id: Uuid },
  { additionalProperties: false },
);
export const ProductParams = Type.Object({ oid: Uuid, pid: Uuid }, { additionalProperties: false });

// ------------------------------------------------------------------ fotos

/**
 * The widths each image is stored in (WebP, 4:3). The browser picks through `srcset`:
 * a phone does not download the 960 px one.
 */
export const IMAGE_WIDTHS = [320, 640, 960] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

/** The address of one width of an image. Immutable: a new image has a new id. */
export function imageUrl(imageId: string, width: ImageWidth): string {
  return `/api/images/${imageId}/${width}.webp`;
}

export const ImageParams = Type.Object(
  {
    imageId: Uuid,
    // Written by hand (not with `IMAGE_WIDTHS.map`) so TypeScript sees the literals.
    file: Type.Union([
      Type.Literal('320.webp'),
      Type.Literal('640.webp'),
      Type.Literal('960.webp'),
    ]),
  },
  { additionalProperties: false },
);
export type ImageParams = Type.Static<typeof ImageParams>;

/** The types accepted on upload (the server confirms by content, not by header). */
export const IMAGE_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** 5 MB: a phone photo already cropped and resized in the browser is far below that. */
export const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

// ------------------------------------------------------------------ categories, stations, price lists

export const Category = Type.Object({ id: Uuid, name: Type.String(), sortOrder: SortOrder });
export type Category = Type.Static<typeof Category>;
export const CreateCategory = Type.Object(
  { name: Name, sortOrder: Type.Optional(SortOrder) },
  { additionalProperties: false },
);
export type CreateCategory = Type.Static<typeof CreateCategory>;
export const UpdateCategory = Type.Partial(Type.Object({ name: Name, sortOrder: SortOrder }), {
  additionalProperties: false,
  minProperties: 1,
});
export type UpdateCategory = Type.Static<typeof UpdateCategory>;
export const CategoryList = Type.Object({ items: Type.Array(Category) });

/** A kitchen station type (grill, sandwiches, desserts). */
export const StationType = Type.Object({ id: Uuid, name: Type.String() });
export type StationType = Type.Static<typeof StationType>;
export const StationTypeInput = Type.Object({ name: Name }, { additionalProperties: false });
export type StationTypeInput = Type.Static<typeof StationTypeInput>;
export const StationTypeList = Type.Object({ items: Type.Array(StationType) });

/** A set of prices ("Lisboa", "Aeroporto") assigned to several stores. */
export const PriceList = Type.Object({ id: Uuid, name: Type.String() });
export type PriceList = Type.Static<typeof PriceList>;
export const PriceListInput = Type.Object({ name: Name }, { additionalProperties: false });
export type PriceListInput = Type.Static<typeof PriceListInput>;
export const PriceListList = Type.Object({ items: Type.Array(PriceList) });

export const AssignPriceList = Type.Object({ priceListId: Uuid }, { additionalProperties: false });
export type AssignPriceList = Type.Static<typeof AssignPriceList>;

// ------------------------------------------------------------------ produtos (rascunho)

export const PriceEntry = Type.Object(
  { priceListId: Uuid, cents: Cents },
  { additionalProperties: false },
);
export type PriceEntry = Type.Static<typeof PriceEntry>;

export const Option = Type.Object({
  id: Uuid,
  name: Type.String(),
  prices: Type.Array(PriceEntry),
});
export type Option = Type.Static<typeof Option>;

/** Rules: "choose 1 size" (1..1), "up to 3 extras" (0..3). Combo meals are groups. */
export const OptionGroup = Type.Object({
  id: Uuid,
  name: Type.String(),
  minSelect: Type.Integer({ minimum: 0 }),
  maxSelect: Type.Integer({ minimum: 1 }),
  options: Type.Array(Option),
});
export type OptionGroup = Type.Static<typeof OptionGroup>;

export const Product = Type.Object({
  id: Uuid,
  categoryId: Uuid,
  name: Type.String(),
  description: Type.Optional(Type.String()),
  sortOrder: SortOrder,
  allergens: Type.Array(Allergen),
  productionMode: ProductionMode,
  stationTypeId: Type.Optional(Uuid),
  /** The image (see `imageUrl`). It changes through its own route, not the product PUT. */
  imageId: Type.Optional(Uuid),
  prices: Type.Array(PriceEntry),
  optionGroups: Type.Array(OptionGroup),
  archived: Type.Boolean(),
  updatedAt: Type.String({ format: 'date-time' }),
});
export type Product = Type.Static<typeof Product>;
export const ProductList = Type.Object({ items: Type.Array(Product) });

/**
 * What the menu manager writes: WITHOUT prices (they have their own route and permission).
 * A group or option with an `id` is an existing one (it keeps its prices); without an `id` it is new.
 */
const OptionInput = Type.Object(
  { id: Type.Optional(Uuid), name: Name },
  { additionalProperties: false },
);
const OptionGroupInput = Type.Object(
  {
    id: Type.Optional(Uuid),
    name: Name,
    minSelect: Type.Integer({ minimum: 0, maximum: 30 }),
    maxSelect: Type.Integer({ minimum: 1, maximum: 30 }),
    options: Type.Array(OptionInput, { minItems: 1, maxItems: 30 }),
  },
  { additionalProperties: false },
);
export const ProductInput = Type.Object(
  {
    categoryId: Uuid,
    name: Name,
    description: Type.Optional(Type.String({ maxLength: 500 })),
    sortOrder: Type.Optional(SortOrder),
    allergens: Type.Array(Allergen, { uniqueItems: true, maxItems: 14 }),
    productionMode: ProductionMode,
    stationTypeId: Type.Optional(Uuid),
    optionGroups: Type.Array(OptionGroupInput, { maxItems: 20 }),
  },
  { additionalProperties: false },
);
export type ProductInput = Type.Static<typeof ProductInput>;

/** Replaces ALL prices of the product and its options. Requires `price:edit`. */
export const ProductPrices = Type.Object(
  {
    prices: Type.Array(PriceEntry, { maxItems: 50 }),
    options: Type.Array(
      Type.Object(
        { optionId: Uuid, prices: Type.Array(PriceEntry, { maxItems: 50 }) },
        { additionalProperties: false },
      ),
      { maxItems: 600 },
    ),
  },
  { additionalProperties: false },
);
export type ProductPrices = Type.Static<typeof ProductPrices>;

// ------------------------------------------------------------------ menu versions

/**
 * A version's state: `active` (in effect), `scheduled` (waiting for its time),
 * `past` (was active, or was overtaken by a newer one) and `cancelled`.
 */
export const MenuVersionStatus = Type.Union([
  Type.Literal('active'),
  Type.Literal('scheduled'),
  Type.Literal('past'),
  Type.Literal('cancelled'),
]);
export type MenuVersionStatus = Type.Static<typeof MenuVersionStatus>;

export const MenuVersionSummary = Type.Object({
  id: Uuid,
  effectiveFrom: Type.String({ format: 'date-time' }),
  publishedBy: Uuid,
  productCount: Type.Integer({ minimum: 0 }),
  /** The same as `status === 'active'` (kept for existing readers). */
  active: Type.Boolean(),
  status: MenuVersionStatus,
  /** A restored version: which one it copies. */
  restoredFrom: Type.Optional(Uuid),
  cancelledAt: Type.Optional(Type.String({ format: 'date-time' })),
});
export type MenuVersionSummary = Type.Static<typeof MenuVersionSummary>;
export const MenuVersionList = Type.Object({ items: Type.Array(MenuVersionSummary) });

export const MenuVersionParams = Type.Object(
  { oid: Uuid, vid: Uuid },
  { additionalProperties: false },
);
export type MenuVersionParams = Type.Static<typeof MenuVersionParams>;

/**
 * Publishing: without `effectiveFrom` (or with a date already past), it takes effect now.
 * With a future date, it is scheduled and the worker activates it then. Up to a year ahead.
 */
export const PublishMenu = Type.Object(
  { effectiveFrom: Type.Optional(Type.String({ format: 'date-time' })) },
  { additionalProperties: false },
);
export type PublishMenu = Type.Static<typeof PublishMenu>;

// ------------------------------------------------------------------ compare and preview

/** What is compared: `active` (the version in effect), `draft` or a version id. */
const MenuRef = Type.Union([
  Type.Literal('active'),
  Type.Literal('draft'),
  Type.String({ format: 'uuid' }),
]);

export const MenuDiffQuery = Type.Object(
  { from: Type.Optional(MenuRef), to: Type.Optional(MenuRef) },
  { additionalProperties: false },
);
export type MenuDiffQuery = Type.Static<typeof MenuDiffQuery>;

/** A price that changes in a price list. Without `before`: it gains a price; without `after`: it loses it. */
export const PriceChange = Type.Object({
  /** The product, or "Group: Option". */
  item: Type.String(),
  priceList: Type.String(),
  before: Type.Optional(Cents),
  after: Type.Optional(Cents),
});
export type PriceChange = Type.Static<typeof PriceChange>;

/** A field that changes, already as display text ("Hambúrgueres" → "Menus"). */
export const FieldChange = Type.Object({
  field: Type.Union([
    Type.Literal('name'),
    Type.Literal('description'),
    Type.Literal('category'),
    Type.Literal('allergens'),
    Type.Literal('productionMode'),
    Type.Literal('station'),
    Type.Literal('image'),
    Type.Literal('options'),
  ]),
  before: Type.Optional(Type.String()),
  after: Type.Optional(Type.String()),
});
export type FieldChange = Type.Static<typeof FieldChange>;

const NamedRef = Type.Object({ id: Uuid, name: Type.String() });

export const MenuDiff = Type.Object({
  from: Type.Union([Type.Literal('draft'), Type.Literal('empty'), Uuid]),
  to: Type.Union([Type.Literal('draft'), Type.Literal('empty'), Uuid]),
  products: Type.Object({
    added: Type.Array(NamedRef),
    removed: Type.Array(NamedRef),
    changed: Type.Array(
      Type.Object({
        id: Uuid,
        name: Type.String(),
        fields: Type.Array(FieldChange),
        prices: Type.Array(PriceChange),
      }),
    ),
  }),
  categories: Type.Object({
    added: Type.Array(Type.String()),
    removed: Type.Array(Type.String()),
    renamed: Type.Array(Type.Object({ from: Type.String(), to: Type.String() })),
  }),
  /** Nothing changes (e.g. publishing the draft would equal the active version). */
  empty: Type.Boolean(),
});
export type MenuDiff = Type.Static<typeof MenuDiff>;

export const MenuPreviewQuery = Type.Object(
  {
    store: Uuid,
    /** `draft` (the default) or a version id (e.g. a scheduled one). */
    version: Type.Optional(Type.Union([Type.Literal('draft'), Type.String({ format: 'uuid' })])),
  },
  { additionalProperties: false },
);
export type MenuPreviewQuery = Type.Static<typeof MenuPreviewQuery>;

// ------------------------------------------------------------------ a store's public menu

export const MenuParams = Type.Object(
  { orgSlug: Type.String({ maxLength: 50 }), storeSlug: Type.String({ maxLength: 50 }) },
  { additionalProperties: false },
);
export type MenuParams = Type.Static<typeof MenuParams>;

/** What the customer sees: only this store's price list price, and nothing internal (stations, draft). */
export const StoreMenu = Type.Object({
  versionId: Uuid,
  currency: Type.String(),
  organization: Type.Object({ name: Type.String(), slug: Type.String() }),
  store: Type.Object({ id: Uuid, name: Type.String(), slug: Type.String() }),
  categories: Type.Array(
    Type.Object({
      id: Uuid,
      name: Type.String(),
      products: Type.Array(
        Type.Object({
          id: Uuid,
          name: Type.String(),
          description: Type.Optional(Type.String()),
          allergens: Type.Array(Allergen),
          imageId: Type.Optional(Uuid),
          priceCents: Cents,
          /** Sold out in this store right now (changes live through the `menu` channel). */
          soldOut: Type.Boolean(),
          optionGroups: Type.Array(
            Type.Object({
              id: Uuid,
              name: Type.String(),
              minSelect: Type.Integer(),
              maxSelect: Type.Integer(),
              options: Type.Array(
                Type.Object({ id: Uuid, name: Type.String(), priceCents: Cents }),
              ),
            }),
          ),
        }),
      ),
    }),
  ),
});
export type StoreMenu = Type.Static<typeof StoreMenu>;

/**
 * The menu "as the customer sees it", from a draft or a version not yet in effect.
 * The same shape as the public menu, but `version` says what is being viewed.
 */
export const MenuPreview = Type.Object({
  version: Type.Union([Type.Literal('draft'), Uuid]),
  menu: Type.Omit(StoreMenu, ['versionId']),
});
export type MenuPreview = Type.Static<typeof MenuPreview>;
