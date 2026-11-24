import { Type } from 'typebox';
import { Uuid } from './common.ts';

/** Dinheiro sempre em cêntimos inteiros, com IVA incluído. */
export const Cents = Type.Integer({ minimum: 0, maximum: 1_000_000 });

/** Os 14 alérgenos de declaração obrigatória na UE (Regulamento 1169/2011, anexo II). */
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
 * Como a cozinha produz o item (plano, §5): por pedido gera um ticket numa posição;
 * de stock pronto e sem cozinha só aparecem na montagem.
 */
export const ProductionMode = Type.Union([
  Type.Literal('made_to_order'),
  Type.Literal('ready_stock'),
  Type.Literal('no_kitchen'),
]);
export type ProductionMode = Type.Static<typeof ProductionMode>;

const Name = Type.String({ minLength: 1, maxLength: 100 });
const SortOrder = Type.Integer({ minimum: 0, maximum: 100_000 });

// ------------------------------------------------------------------ parâmetros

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
 * As larguras em que cada foto é guardada (WebP, 4:3). O browser escolhe pelo `srcset`:
 * um telemóvel não descarrega a de 960 px.
 */
export const IMAGE_WIDTHS = [320, 640, 960] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

/** O endereço de uma largura de uma foto. Imutável: uma foto nova tem um id novo. */
export function imageUrl(imageId: string, width: ImageWidth): string {
  return `/api/images/${imageId}/${width}.webp`;
}

export const ImageParams = Type.Object(
  {
    imageId: Uuid,
    // Escrito à mão (e não com `IMAGE_WIDTHS.map`) para o TypeScript ver os literais.
    file: Type.Union([
      Type.Literal('320.webp'),
      Type.Literal('640.webp'),
      Type.Literal('960.webp'),
    ]),
  },
  { additionalProperties: false },
);
export type ImageParams = Type.Static<typeof ImageParams>;

/** Os tipos que se aceitam no envio (o servidor confirma pelo conteúdo, não pelo cabeçalho). */
export const IMAGE_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** 5 MB: uma foto de telemóvel já cortada e reduzida no browser fica muito abaixo. */
export const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

// ------------------------------------------------------------------ categorias, posições, tabelas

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

/** Um tipo de posição da cozinha (grelhador, sanduíches, sobremesas). */
export const StationType = Type.Object({ id: Uuid, name: Type.String() });
export type StationType = Type.Static<typeof StationType>;
export const StationTypeInput = Type.Object({ name: Name }, { additionalProperties: false });
export type StationTypeInput = Type.Static<typeof StationTypeInput>;
export const StationTypeList = Type.Object({ items: Type.Array(StationType) });

/** Um conjunto de preços ("Lisboa", "Aeroporto") atribuído a várias lojas. */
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

/** Regras: "escolha 1 tamanho" (1..1), "até 3 extras" (0..3). Os menus compostos são grupos. */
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
  /** A foto (ver `imageUrl`). Muda-se pela rota própria, e não pelo PUT do produto. */
  imageId: Type.Optional(Uuid),
  prices: Type.Array(PriceEntry),
  optionGroups: Type.Array(OptionGroup),
  archived: Type.Boolean(),
  updatedAt: Type.String({ format: 'date-time' }),
});
export type Product = Type.Static<typeof Product>;
export const ProductList = Type.Object({ items: Type.Array(Product) });

/**
 * O que o gestor de menu escreve: SEM preços (têm rota e permissão próprias).
 * Um grupo ou opção com `id` é um que já existe (mantém os seus preços); sem `id` é novo.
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

/** Substitui TODOS os preços do produto e das suas opções. Exige `price:edit`. */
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

// ------------------------------------------------------------------ versões do menu

export const MenuVersionSummary = Type.Object({
  id: Uuid,
  effectiveFrom: Type.String({ format: 'date-time' }),
  publishedBy: Uuid,
  productCount: Type.Integer({ minimum: 0 }),
  active: Type.Boolean(),
});
export type MenuVersionSummary = Type.Static<typeof MenuVersionSummary>;
export const MenuVersionList = Type.Object({ items: Type.Array(MenuVersionSummary) });

// ------------------------------------------------------------------ menu público de uma loja

export const MenuParams = Type.Object(
  { orgSlug: Type.String({ maxLength: 50 }), storeSlug: Type.String({ maxLength: 50 }) },
  { additionalProperties: false },
);
export type MenuParams = Type.Static<typeof MenuParams>;

/** O que o cliente vê: só o preço da tabela desta loja, e nada interno (posições, rascunho). */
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
          /** Esgotado nesta loja agora (muda em direto pelo canal `menu`). */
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
