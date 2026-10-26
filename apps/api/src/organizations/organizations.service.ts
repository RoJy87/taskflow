import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { OrgRole, permissionsFor } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { MailService } from '../mail/mail.service';
import { pageArgs, paginated } from '../common/dto/pagination.dto';
import {
  CreateOrganizationDto,
  DeleteOrganizationDto,
  InviteMemberDto,
  TransferOwnershipDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
} from './dto/organization.dto';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async create(userId: string, dto: CreateOrganizationDto) {
    const slug = await this.uniqueSlug(dto.name);
    const org = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: { name: dto.name.trim(), slug, createdById: userId },
      });
      await tx.orgMember.create({ data: { orgId: created.id, userId, role: 'OWNER' } });
      await tx.orgAuditLog.create({
        data: { orgId: created.id, actorId: userId, action: 'organization.created' },
      });
      // Дефолтные настройки уведомлений не создаём заранее: отсутствие записи = включено.
      return created;
    });
    return { ...this.toDto(org), role: 'OWNER' as OrgRole, permissions: permissionsFor('OWNER') };
  }

  async listForUser(userId: string) {
    const memberships = await this.prisma.orgMember.findMany({
      where: { userId },
      include: {
        org: {
          select: {
            id: true,
            name: true,
            slug: true,
            createdAt: true,
            _count: { select: { members: true, projects: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      id: m.org.id,
      name: m.org.name,
      slug: m.org.slug,
      role: m.role,
      memberCount: m.org._count.members,
      projectCount: m.org._count.projects,
      createdAt: m.org.createdAt.toISOString(),
    }));
  }

  async get(orgId: string, role: OrgRole) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: {
        id: true,
        name: true,
        slug: true,
        settings: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { members: true, projects: true } },
      },
    });
    if (!org) throw AppException.notFound('Organization');
    const { _count, createdAt, updatedAt, ...rest } = org;
    return {
      ...rest,
      memberCount: _count.members,
      projectCount: _count.projects,
      role,
      permissions: permissionsFor(role),
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    };
  }

  async update(orgId: string, dto: UpdateOrganizationDto, actorId: string) {
    const org = await this.prisma.organization.update({
      where: { id: orgId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.settings !== undefined ? { settings: dto.settings as object } : {}),
      },
    });
    await this.audit(orgId, actorId, 'organization.updated', null, { fields: Object.keys(dto) });
    return this.toDto(org);
  }

  async remove(orgId: string, dto: DeleteOrganizationDto, _actorId: string): Promise<void> {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { slug: true },
    });
    if (!org) throw AppException.notFound('Organization');
    if (org.slug !== dto.confirmSlug) {
      throw AppException.badRequest('confirmation slug does not match');
    }
    await this.prisma.organization.delete({ where: { id: orgId } });
  }

  async members(orgId: string, page: number, pageSize: number) {
    const { skip, take } = pageArgs(page, pageSize);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.orgMember.findMany({
        where: { orgId },
        include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        skip,
        take,
      }),
      this.prisma.orgMember.count({ where: { orgId } }),
    ]);
    return paginated(
      rows.map((m) => ({
        id: m.id,
        userId: m.userId,
        role: m.role,
        user: m.user,
        createdAt: m.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }

  async updateMemberRole(
    orgId: string,
    targetUserId: string,
    dto: UpdateMemberRoleDto,
    actorId: string,
    actorRole: OrgRole,
  ) {
    const target = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: targetUserId } },
    });
    if (!target) throw AppException.notFound('Member');
    if (target.role === 'OWNER') {
      throw AppException.forbidden('Owner role can only be changed through ownership transfer');
    }
    if (actorRole === 'ADMIN' && target.role === 'ADMIN') {
      throw AppException.forbidden('Admins cannot change the role of another admin');
    }
    if (targetUserId === actorId) {
      throw AppException.badRequest('You cannot change your own role');
    }

    const updated = await this.prisma.orgMember.update({
      where: { id: target.id },
      data: { role: dto.role },
    });
    await this.audit(orgId, actorId, 'member.role_changed', targetUserId, {
      from: target.role,
      to: dto.role,
    });
    return { userId: updated.userId, role: updated.role };
  }

  async removeMember(orgId: string, targetUserId: string, actorId: string, actorRole: OrgRole) {
    const target = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: targetUserId } },
    });
    if (!target) throw AppException.notFound('Member');
    if (target.role === 'OWNER') {
      throw AppException.forbidden('Owner cannot be removed; transfer ownership first');
    }
    if (actorRole === 'ADMIN' && target.role === 'ADMIN') {
      throw AppException.forbidden('Admins cannot remove another admin');
    }
    await this.prisma.orgMember.delete({ where: { id: target.id } });
    await this.audit(orgId, actorId, 'member.removed', targetUserId);
  }

  async leave(orgId: string, userId: string): Promise<void> {
    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId } },
    });
    if (!membership) throw AppException.notFound('Membership');
    if (membership.role === 'OWNER') {
      const owners = await this.prisma.orgMember.count({ where: { orgId, role: 'OWNER' } });
      if (owners <= 1) {
        throw AppException.badRequest('Transfer ownership or delete the organization before leaving');
      }
    }
    await this.prisma.orgMember.delete({ where: { id: membership.id } });
    await this.audit(orgId, userId, 'member.left', userId);
  }

  async transferOwnership(orgId: string, dto: TransferOwnershipDto, actorId: string) {
    if (dto.userId === actorId) throw AppException.badRequest('You are already the owner');
    const target = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: dto.userId } },
    });
    if (!target) throw AppException.notFound('Member');

    await this.prisma.$transaction([
      this.prisma.orgMember.update({
        where: { orgId_userId: { orgId, userId: dto.userId } },
        data: { role: 'OWNER' },
      }),
      this.prisma.orgMember.update({
        where: { orgId_userId: { orgId, userId: actorId } },
        data: { role: dto.demoteSelfToAdmin === false ? 'MEMBER' : 'ADMIN' },
      }),
    ]);
    await this.audit(orgId, actorId, 'organization.ownership_transferred', dto.userId);
    return { ok: true };
  }

  async invite(orgId: string, dto: InviteMemberDto, actorId: string, actorName: string, actorRole: OrgRole) {
    const role = dto.role ?? 'MEMBER';
    if (role === 'OWNER') throw AppException.badRequest('Cannot invite an owner');
    if (actorRole === 'ADMIN' && role === 'ADMIN') {
      throw AppException.forbidden('Admins cannot invite other admins');
    }

    const email = dto.email?.trim().toLowerCase() ?? null;
    if (email) {
      const existingUser = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existingUser) {
        const alreadyMember = await this.prisma.orgMember.findUnique({
          where: { orgId_userId: { orgId, userId: existingUser.id } },
        });
        if (alreadyMember) throw AppException.conflict('User is already a member of this organization');
      }
      const pending = await this.prisma.invitation.findFirst({
        where: { orgId, email, status: 'PENDING', expiresAt: { gt: new Date() } },
      });
      if (pending) throw AppException.conflict('An invitation for this email is already pending');
    }

    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { name: true },
    });
    const token = randomBytes(32).toString('base64url');
    const invitation = await this.prisma.invitation.create({
      data: {
        orgId,
        email,
        role,
        token,
        invitedById: actorId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',')[0];
    const link = `${webOrigin}/invite/${token}`;
    if (email) {
      await this.mail.sendInvitation(email, org.name, actorName, link);
    }
    await this.audit(orgId, actorId, 'member.invited', email ?? 'link', { role });

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      token,
      link,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
    };
  }

  async invitations(orgId: string, page: number, pageSize: number) {
    const { skip, take } = pageArgs(page, pageSize);
    const where = { orgId, status: 'PENDING' as const, expiresAt: { gt: new Date() } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.invitation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { invitedBy: { select: { id: true, name: true } } },
      }),
      this.prisma.invitation.count({ where }),
    ]);
    return paginated(
      rows.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        status: i.status,
        invitedBy: i.invitedBy,
        expiresAt: i.expiresAt.toISOString(),
        createdAt: i.createdAt.toISOString(),
        link: i.email ? null : `${(process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',')[0]}/invite/${i.token}`,
      })),
      total,
      page,
      pageSize,
    );
  }

  async revokeInvitation(orgId: string, invitationId: string, actorId: string): Promise<void> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { id: invitationId, orgId },
    });
    if (!invitation) throw AppException.notFound('Invitation');
    await this.prisma.invitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED' },
    });
    await this.audit(orgId, actorId, 'invitation.revoked', invitationId);
  }

  async previewInvitation(token: string) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { token },
      include: {
        org: { select: { id: true, name: true, slug: true } },
        invitedBy: { select: { name: true } },
      },
    });
    if (!invitation) throw AppException.notFound('Invitation');
    if (invitation.status !== 'PENDING') {
      throw new AppException('INVITATION_ACCEPTED', 'This invitation is no longer valid');
    }
    if (invitation.expiresAt.getTime() < Date.now()) {
      throw new AppException('INVITATION_EXPIRED', 'This invitation has expired');
    }
    return {
      orgName: invitation.org.name,
      orgSlug: invitation.org.slug,
      role: invitation.role,
      email: invitation.email,
      invitedBy: invitation.invitedBy.name,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async acceptInvitation(token: string, userId: string, userEmail: string) {
    const invitation = await this.prisma.invitation.findUnique({ where: { token } });
    if (!invitation) throw AppException.notFound('Invitation');
    if (invitation.status !== 'PENDING') {
      throw new AppException('INVITATION_ACCEPTED', 'This invitation is no longer valid');
    }
    if (invitation.expiresAt.getTime() < Date.now()) {
      await this.prisma.invitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } });
      throw new AppException('INVITATION_EXPIRED', 'This invitation has expired');
    }
    if (invitation.email && invitation.email !== userEmail.toLowerCase()) {
      throw AppException.forbidden('This invitation was issued for a different email address');
    }

    const existing = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: invitation.orgId, userId } },
    });
    if (existing) {
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', acceptedById: userId, acceptedAt: new Date() },
      });
      return { orgId: invitation.orgId, alreadyMember: true };
    }

    await this.prisma.$transaction([
      this.prisma.orgMember.create({
        data: { orgId: invitation.orgId, userId, role: invitation.role },
      }),
      this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', acceptedById: userId, acceptedAt: new Date() },
      }),
    ]);
    await this.audit(invitation.orgId, userId, 'invitation.accepted', userId, { role: invitation.role });
    return { orgId: invitation.orgId, alreadyMember: false };
  }

  async auditLogs(orgId: string, page: number, pageSize: number) {
    const { skip, take } = pageArgs(page, pageSize);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.orgAuditLog.findMany({
        where: { orgId },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { actor: { select: { id: true, name: true } } },
      }),
      this.prisma.orgAuditLog.count({ where: { orgId } }),
    ]);
    return paginated(
      rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      total,
      page,
      pageSize,
    );
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'org';
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const exists = await this.prisma.organization.findUnique({ where: { slug: candidate } });
      if (!exists) return candidate;
    }
    return `${base}-${randomBytes(3).toString('hex')}`;
  }

  private async audit(orgId: string, actorId: string | null, action: string, target: string | null, meta?: object) {
    await this.prisma.orgAuditLog
      .create({ data: { orgId, actorId, action, target, meta: (meta ?? undefined) as object | undefined } })
      .catch(() => undefined);
  }

  private toDto(org: { id: string; name: string; slug: string; createdAt: Date; updatedAt: Date }) {
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.createdAt.toISOString(),
      updatedAt: org.updatedAt.toISOString(),
    };
  }
}
