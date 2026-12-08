import type {
  Organization,
  OrgMembership,
  OrgRole,
  Store,
  StoreMembership,
  StoreRole,
  UpdateOrganization,
  UpdateStore,
} from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import { InviteModel, OrganizationModel, StoreModel } from './model.ts';
import type {
  InviteRecord,
  InviteRepository,
  OrganizationRepository,
  StoreAccessRecord,
  StoreRepository,
} from './repository.ts';

// The shape documents come out of `.lean()`. None of these types leaves the repository.
type StoredOrganization = {
  _id: string;
  name: string;
  slug: string;
  currency: string;
  /** Missing in documents from before the policy: counts as `false`. */
  managersCanDisableProducts?: boolean;
  members: { userId: string; role: OrgRole }[];
  createdAt: Date;
};

type StoredStore = {
  _id: string;
  organizationId: string;
  name: string;
  slug: string;
  timezone: string;
  orderPrefix: string;
  priceListId?: string;
  members: { userId: string; role: StoreRole }[];
  createdAt: Date;
};

// _id → id and Date → ISO at the boundary. Members never leave through here.
function toOrganization(doc: StoredOrganization): Organization {
  return {
    id: doc._id,
    name: doc.name,
    slug: doc.slug,
    currency: doc.currency,
    managersCanDisableProducts: doc.managersCanDisableProducts ?? false,
    createdAt: doc.createdAt.toISOString(),
  };
}

function toStore(doc: StoredStore): Store {
  return {
    id: doc._id,
    organizationId: doc.organizationId,
    name: doc.name,
    slug: doc.slug,
    timezone: doc.timezone,
    orderPrefix: doc.orderPrefix,
    ...(doc.priceListId ? { priceListId: doc.priceListId } : {}),
    createdAt: doc.createdAt.toISOString(),
  };
}

const ORG_FIELDS = {
  name: 1,
  slug: 1,
  currency: 1,
  managersCanDisableProducts: 1,
  createdAt: 1,
} as const;
const STORE_FIELDS = {
  organizationId: 1,
  name: 1,
  slug: 1,
  timezone: 1,
  orderPrefix: 1,
  priceListId: 1,
  createdAt: 1,
} as const;

export class MongoOrganizationRepository implements OrganizationRepository {
  async create(input: { name: string; slug: string; ownerId: string }) {
    try {
      const doc = await OrganizationModel.create({
        name: input.name,
        slug: input.slug,
        members: [{ userId: input.ownerId, role: 'org_owner' }],
      });
      return toOrganization(doc.toObject<StoredOrganization>());
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
  }

  async update(ctx: TenantContext, patch: UpdateOrganization) {
    const doc = await OrganizationModel.findOneAndUpdate(
      { _id: ctx.organizationId },
      { $set: patch },
      { returnDocument: 'after', runValidators: true, projection: ORG_FIELDS },
    ).lean<StoredOrganization>();
    return doc ? toOrganization(doc) : null;
  }

  async findById(ctx: TenantContext) {
    const doc = await OrganizationModel.findById(
      ctx.organizationId,
      ORG_FIELDS,
    ).lean<StoredOrganization>();
    return doc ? toOrganization(doc) : null;
  }

  async roleOf(organizationId: string, userId: string) {
    // `members.$` returns only the member that matched the filter, not the whole list.
    const doc = await OrganizationModel.findOne(
      { _id: organizationId, 'members.userId': userId },
      { 'members.$': 1 },
    ).lean<Pick<StoredOrganization, 'members'>>();
    return doc?.members[0]?.role;
  }

  async listForMember(userId: string): Promise<OrgMembership[]> {
    const docs = await OrganizationModel.find(
      { 'members.userId': userId },
      { name: 1, slug: 1, 'members.$': 1 },
    )
      .sort({ name: 1 })
      .lean<Pick<StoredOrganization, '_id' | 'name' | 'slug' | 'members'>[]>();
    return docs.flatMap((doc) => {
      const role = doc.members[0]?.role;
      return role ? [{ id: doc._id, name: doc.name, slug: doc.slug, role }] : [];
    });
  }

  async setMember(ctx: TenantContext, userId: string, role: OrgRole) {
    // First try to change an existing member's role; if there is none, add one.
    const updated = await OrganizationModel.updateOne(
      { _id: ctx.organizationId, 'members.userId': userId },
      { $set: { 'members.$.role': role } },
    );
    if (updated.matchedCount > 0) return true;
    const added = await OrganizationModel.updateOne(
      { _id: ctx.organizationId, 'members.userId': { $ne: userId } },
      { $push: { members: { userId, role } } },
    );
    return added.matchedCount > 0;
  }

  async listMembers(ctx: TenantContext) {
    const doc = await OrganizationModel.findById(ctx.organizationId, {
      members: 1,
    }).lean<Pick<StoredOrganization, 'members'>>();
    return doc?.members ?? [];
  }

  async removeMember(ctx: TenantContext, userId: string) {
    const res = await OrganizationModel.updateOne(
      {
        _id: ctx.organizationId,
        $or: [
          // either not an owner…
          { members: { $elemMatch: { userId, role: { $ne: 'org_owner' } } } },
          // …or an owner, but another owner remains.
          {
            'members.userId': userId,
            members: { $elemMatch: { role: 'org_owner', userId: { $ne: userId } } },
          },
        ],
      },
      { $pull: { members: { userId } } },
    );
    if (res.modifiedCount === 1) return 'removed' as const;
    return (await this.roleOf(ctx.organizationId, userId))
      ? ('last_owner' as const)
      : ('not_member' as const);
  }

  async soleOwnerOf(userId: string) {
    // Owner here, and no other member is an owner.
    const docs = await OrganizationModel.find(
      {
        members: { $elemMatch: { userId, role: 'org_owner' } },
        $nor: [{ members: { $elemMatch: { role: 'org_owner', userId: { $ne: userId } } } }],
      },
      { name: 1 },
    ).lean<{ _id: string; name: string }[]>();
    return docs.map((d) => ({ id: d._id, name: d.name }));
  }

  async leaveAll(userId: string) {
    // The same condition as `removeMember`, in the filter: never leaves an organization without an owner.
    await OrganizationModel.updateMany(
      {
        $or: [
          { members: { $elemMatch: { userId, role: { $ne: 'org_owner' } } } },
          {
            'members.userId': userId,
            members: { $elemMatch: { role: 'org_owner', userId: { $ne: userId } } },
          },
        ],
      },
      { $pull: { members: { userId } } },
    );
  }

  async findByIdPublic(organizationId: string) {
    const doc = await OrganizationModel.findById(
      organizationId,
      ORG_FIELDS,
    ).lean<StoredOrganization>();
    return doc ? toOrganization(doc) : null;
  }

  async findBySlug(slug: string) {
    const doc = await OrganizationModel.findOne({ slug }, ORG_FIELDS).lean<StoredOrganization>();
    return doc ? toOrganization(doc) : null;
  }
}

export class MongoStoreRepository implements StoreRepository {
  async create(
    ctx: TenantContext,
    input: { slug: string; name: string; timezone: string; orderPrefix: string },
  ) {
    try {
      const doc = await StoreModel.create({ ...input, organizationId: ctx.organizationId });
      return toStore(doc.toObject<StoredStore>());
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
  }

  async findById(ctx: StoreContext) {
    const doc = await StoreModel.findOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      STORE_FIELDS,
    ).lean<StoredStore>();
    return doc ? toStore(doc) : null;
  }

  async list(ctx: TenantContext, filter: { memberUserId?: string }) {
    const docs = await StoreModel.find(
      {
        organizationId: ctx.organizationId,
        ...(filter.memberUserId ? { 'members.userId': filter.memberUserId } : {}),
      },
      STORE_FIELDS,
    )
      .sort({ name: 1 })
      .lean<StoredStore[]>();
    return docs.map(toStore);
  }

  async update(ctx: StoreContext, patch: UpdateStore) {
    const doc = await StoreModel.findOneAndUpdate(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      { $set: patch },
      { returnDocument: 'after', runValidators: true, projection: STORE_FIELDS },
    ).lean<StoredStore>();
    return doc ? toStore(doc) : null;
  }

  async accessRecord(storeId: string, userId: string): Promise<StoreAccessRecord | null> {
    const doc = await StoreModel.findById(storeId, {
      organizationId: 1,
      // $elemMatch in the projection: only this person's member entry, if any.
      members: { $elemMatch: { userId } },
    }).lean<Pick<StoredStore, 'organizationId' | 'members'>>();
    if (!doc) return null;
    return { organizationId: doc.organizationId, role: doc.members?.[0]?.role };
  }

  async isMemberOfAnyStore(organizationId: string, userId: string) {
    const found = await StoreModel.exists({ organizationId, 'members.userId': userId });
    return found !== null;
  }

  async listForMember(userId: string): Promise<StoreMembership[]> {
    const docs = await StoreModel.find(
      { 'members.userId': userId },
      { organizationId: 1, name: 1, slug: 1, 'members.$': 1 },
    )
      .sort({ name: 1 })
      .lean<Pick<StoredStore, '_id' | 'organizationId' | 'name' | 'slug' | 'members'>[]>();
    return docs.flatMap((doc) => {
      const role = doc.members[0]?.role;
      return role
        ? [
            {
              id: doc._id,
              organizationId: doc.organizationId,
              name: doc.name,
              slug: doc.slug,
              role,
            },
          ]
        : [];
    });
  }

  async setMember(ctx: StoreContext, userId: string, role: StoreRole) {
    const filter = { _id: ctx.storeId, organizationId: ctx.organizationId };
    const updated = await StoreModel.updateOne(
      { ...filter, 'members.userId': userId },
      { $set: { 'members.$.role': role } },
    );
    if (updated.matchedCount > 0) return true;
    const added = await StoreModel.updateOne(
      { ...filter, 'members.userId': { $ne: userId } },
      { $push: { members: { userId, role } } },
    );
    return added.matchedCount > 0;
  }

  async listMembers(ctx: StoreContext) {
    const doc = await StoreModel.findOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      { members: 1 },
    ).lean<Pick<StoredStore, 'members'>>();
    return doc?.members ?? [];
  }

  async removeMember(ctx: StoreContext, userId: string) {
    const res = await StoreModel.updateOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId, 'members.userId': userId },
      { $pull: { members: { userId } } },
    );
    return res.modifiedCount === 1;
  }

  async leaveAll(userId: string) {
    const ids = (
      await StoreModel.find({ 'members.userId': userId }, { _id: 1 }).lean<{ _id: string }[]>()
    ).map((d) => d._id);
    if (ids.length > 0) {
      await StoreModel.updateMany({ _id: { $in: ids } }, { $pull: { members: { userId } } });
    }
    return ids;
  }

  async setPriceList(ctx: StoreContext, priceListId: string) {
    const res = await StoreModel.updateOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      { $set: { priceListId } },
    );
    return res.matchedCount > 0;
  }

  async findByIdPublic(storeId: string) {
    const doc = await StoreModel.findById(storeId, STORE_FIELDS).lean<StoredStore>();
    return doc ? toStore(doc) : null;
  }

  async findBySlug(ctx: TenantContext, slug: string) {
    const doc = await StoreModel.findOne(
      { organizationId: ctx.organizationId, slug },
      STORE_FIELDS,
    ).lean<StoredStore>();
    return doc ? toStore(doc) : null;
  }

  async listIds(ctx: TenantContext) {
    const docs = await StoreModel.find({ organizationId: ctx.organizationId }, { _id: 1 }).lean<
      { _id: string }[]
    >();
    return docs.map((d) => d._id);
  }
}

type StoredInvite = Omit<InviteRecord, 'id' | 'storeId' | 'usedAt'> & {
  _id: string;
  storeId?: string;
  usedAt?: Date;
};

const toInvite = ({ _id, storeId, usedAt, ...rest }: StoredInvite): InviteRecord => ({
  id: _id,
  ...rest,
  storeId,
  usedAt,
});

export class MongoInviteRepository implements InviteRepository {
  async create(input: Omit<InviteRecord, 'id' | 'usedAt'> & { tokenHash: string }) {
    const { storeId, ...rest } = input;
    // With an array, to use the transaction session (AsyncLocalStorage).
    const [doc] = await InviteModel.create([{ ...rest, ...(storeId ? { storeId } : {}) }]);
    if (!doc) throw new Error('Invite not created');
    return toInvite(doc.toObject<StoredInvite>());
  }

  async findByTokenHash(tokenHash: string) {
    const doc = await InviteModel.findOne({ tokenHash }, { tokenHash: 0 }).lean<StoredInvite>();
    return doc ? toInvite(doc) : null;
  }

  async markUsed(id: string, userId: string, now: Date) {
    // The source state in the filter: two clicks on "Accept" → only one wins.
    const res = await InviteModel.updateOne(
      { _id: id, usedAt: { $exists: false }, expiresAt: { $gt: now } },
      { $set: { usedAt: now, usedBy: userId } },
    );
    return res.modifiedCount === 1;
  }
}
