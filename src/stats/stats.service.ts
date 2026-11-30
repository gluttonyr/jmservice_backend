import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UtilisateurService } from 'src/utilisateur/utilisateur.service';
import { DiscussionService } from 'src/discussion/discussion.service';
import { MessageService } from 'src/message/message.service';
import { PresenceService } from 'src/presence/presence.service';
import { DiscussionType } from 'src/discussion/entities/discussion.entity';

@Injectable()
export class StatsService {
  constructor(
    private readonly utilisateurService: UtilisateurService,
    private readonly discussionService: DiscussionService,
    private readonly messageService: MessageService,
    private readonly presenceService: PresenceService,
    private readonly dataSource: DataSource,
  ) {}

  async getAdminDashboardStats() {
    const [usersTotal, usersNewToday, supportTotal, forumDiscussions] = await Promise.all([
      this.utilisateurService.count(),
      this.utilisateurService.countNewToday(),
      this.discussionService.countByType(DiscussionType.SUPPORT),
      this.discussionService.getDiscussionByType(DiscussionType.FORUM),
    ]);

    const forumDiscussion = forumDiscussions[0];
    const forumMessages = forumDiscussion
      ? await this.messageService.countByDiscussion(forumDiscussion.trackingId)
      : 0;

    return {
      usersTotal,
      usersNewToday,
      usersOnline: this.presenceService.getOnlineCount(),
      supportTotal,
      forumMessages,
    };
  }

  /**
   * Deposits and withdrawals between two days, both included (YYYY-MM-DD, Lomé time = GMT).
   * Amounts count VALIDEE transactions only; the other statuses are counted apart.
   * A transaction belongs to the day it was created.
   */
  async getTransactionStats(du?: string, au?: string) {
    const today = new Date().toISOString().slice(0, 10);
    const from = du || today;
    const to = au || from;
    const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
    if (!isDay(from) || !isDay(to)) throw new BadRequestException('Dates invalides (format AAAA-MM-JJ)');
    if (from > to) throw new BadRequestException('La date de début doit précéder la date de fin');
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    if (days > 366) throw new BadRequestException('Période limitée à un an');

    const range = `t.created_at >= $1::date AND t.created_at < ($2::date + 1)`;
    const params = [from, to];
    const num = (v: unknown) => Number(v ?? 0);

    const [byStatus, byDay, byOperator, byBookmaker] = await Promise.all([
      this.dataSource.query(
        `SELECT t.type, t.statut, COUNT(*)::int AS nombre, COALESCE(SUM(t.montant), 0)::bigint AS montant
           FROM transactions t WHERE ${range} GROUP BY t.type, t.statut`, params),
      this.dataSource.query(
        `SELECT to_char(t.created_at, 'YYYY-MM-DD') AS jour, t.type, COUNT(*)::int AS nombre, COALESCE(SUM(t.montant), 0)::bigint AS montant
           FROM transactions t WHERE ${range} AND t.statut = 'VALIDEE' GROUP BY 1, t.type`, params),
      this.dataSource.query(
        `SELECT COALESCE(t.operateur, 'Inconnu') AS nom, t.type, COUNT(*)::int AS nombre, COALESCE(SUM(t.montant), 0)::bigint AS montant
           FROM transactions t WHERE ${range} AND t.statut = 'VALIDEE' GROUP BY 1, t.type`, params),
      this.dataSource.query(
        `SELECT t.bookmaker AS nom, t.type, COUNT(*)::int AS nombre, COALESCE(SUM(t.montant), 0)::bigint AS montant
           FROM transactions t WHERE ${range} AND t.statut = 'VALIDEE' GROUP BY 1, t.type`, params),
    ]);

    const empty = () => ({ montant: 0, nombre: 0 });
    const totals = { depots: empty(), retraits: empty() };
    const autres = { enCours: 0, rejetees: 0, annulees: 0 };
    for (const r of byStatus) {
      if (r.statut === 'VALIDEE') {
        const t = r.type === 'DEPOT' ? totals.depots : totals.retraits;
        t.montant += num(r.montant); t.nombre += num(r.nombre);
      } else if (r.statut === 'REJETEE') autres.rejetees += num(r.nombre);
      else if (r.statut === 'ANNULEE') autres.annulees += num(r.nombre);
      else autres.enCours += num(r.nombre);
    }

    // One row per day of the period (days without operations are zero), for the chart.
    const daily = new Map<string, { jour: string; depots: number; retraits: number; nombre: number }>();
    for (let i = 0; i < days; i++) {
      const jour = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      daily.set(jour, { jour, depots: 0, retraits: 0, nombre: 0 });
    }
    for (const r of byDay) {
      const d = daily.get(r.jour);
      if (!d) continue;
      if (r.type === 'DEPOT') d.depots += num(r.montant); else d.retraits += num(r.montant);
      d.nombre += num(r.nombre);
    }

    const split = (rows: any[]) => {
      const map = new Map<string, { nom: string; depots: number; retraits: number; nombre: number }>();
      for (const r of rows) {
        const e = map.get(r.nom) ?? { nom: r.nom, depots: 0, retraits: 0, nombre: 0 };
        if (r.type === 'DEPOT') e.depots += num(r.montant); else e.retraits += num(r.montant);
        e.nombre += num(r.nombre);
        map.set(r.nom, e);
      }
      return [...map.values()].sort((a, b) => b.depots + b.retraits - (a.depots + a.retraits));
    };

    return {
      du: from,
      au: to,
      depots: totals.depots,
      retraits: totals.retraits,
      solde: totals.depots.montant - totals.retraits.montant,
      autres,
      parJour: [...daily.values()],
      parOperateur: split(byOperator),
      parBookmaker: split(byBookmaker),
    };
  }
}
