import { Injectable, BadRequestException, OnModuleInit } from '@nestjs/common';
import { OperateurRepository } from './operateur.repository';
import { Operateur } from './entities/operateur.entity';
import { CreateOperateurDto } from './dto/create-operateur.dto';
import { UpdateOperateurDto } from './dto/update-operateur.dto';
import { OperateurMapper } from './mappers/operateur.mapper';
import { randomUUID } from 'node:crypto';

type OperateurSeed = {
  nom: string;
  /** Former names: the operator, its transactions and captured SMS are renamed at start-up. */
  anciensNoms?: string[];
  notification_name: string;
  formatUssd: string;
  notificationPackageAdmin: string;
  notificationTitleAdmin: string;
  notificationPatternAdmin: string;
};

// Old name -> current name. An app installed before a renaming may still send the old name (operator list
// kept in memory, admin capture phone): it is still accepted and recorded under the current name.
const ANCIENS_NOMS = new Map<string, string>();

const DEFAULT_OPERATEURS: OperateurSeed[] = [
  {
    // Yas renamed its Mobile Money service (formerly TMoney).
    nom: 'Mixx by Yas',
    anciensNoms: ['TMoney'],
    notification_name: 'JM SERVICES',
    formatUssd: '*145*5*{montant}*1000336#',
    notificationPackageAdmin: '',
    // SMS sender shown on the admin phone; Mati-Pay only keeps SMS from these senders.
    notificationTitleAdmin: 'Mixx Togo',
    notificationPatternAdmin: 'Paiement de\\s+(?<montant>[\\d\\s]+)\\s+FCFA(?: effectué par\\s+(?<telephone>\\d+))?[\\s\\S]*?Ref\\s*:\\s*(?<reference>\\d+)',
  },
  {
    nom: 'Flooz',
    notification_name: 'JM SERVICES',
    formatUssd: '*155*2*2*22879320467*22879320467*{montant}#',
    notificationPackageAdmin: '',
    notificationTitleAdmin: 'MoovMoney',
    notificationPatternAdmin: '(?=[\\s\\S]*?Montant\\s*:\\s*(?<montant>[\\d\\s,.]+)\\s*FCFA)(?=[\\s\\S]*?Numero du client\\s*:\\s*(?<telephone>\\d+))(?=[\\s\\S]*?Txn ID\\s*:\\s*(?<reference>\\d+))',
  },
];

for (const seed of DEFAULT_OPERATEURS) {
  for (const ancien of seed.anciensNoms ?? []) ANCIENS_NOMS.set(ancien.toLowerCase(), seed.nom);
}

@Injectable()
export class OperateurService implements OnModuleInit {
  constructor(
    private readonly operateurRepository: OperateurRepository,
    private readonly operateurMapper: OperateurMapper,
  ) {}

  async onModuleInit() {
    await this.seedDefaultOperateurs();
  }

  private async seedDefaultOperateurs() {
    const defaultImages: Record<string, string> = { 'Mixx by Yas': 'tmoney.webp', Flooz: 'flooz.webp' };
    for (const { anciensNoms = [], ...seed } of DEFAULT_OPERATEURS) {
      await this.renameFromFormerNames(seed.nom, anciensNoms);
      const existing = await this.operateurRepository.findByNom(seed.nom);
      if (!existing) {
        await this.operateurRepository.save({
          trackingId: randomUUID(),
          ...seed,
          imageUrl: defaultImages[seed.nom],
          active: true,
        });
        continue;
      }

      // Synchronise les modèles techniques sans écraser l'image ni l'activation admin.
      Object.assign(existing, {
        ...seed,
        notificationPackageAdmin: seed.notificationPackageAdmin || existing.notificationPackageAdmin || '',
        notificationTitleAdmin: seed.notificationTitleAdmin || existing.notificationTitleAdmin || '',
      });
      await this.operateurRepository.save(existing);
    }
  }

  /**
   * Renamed operator: its row keeps its id, image and activation; the transactions and captured SMS
   * recorded under the former name follow, so pending deposits still match their payment SMS.
   */
  private async renameFromFormerNames(nom: string, anciensNoms: string[]) {
    for (const ancien of anciensNoms) {
      const former = await this.operateurRepository.findByNom(ancien);
      if (former && !(await this.operateurRepository.findByNom(nom))) {
        former.nom = nom;
        await this.operateurRepository.save(former);
      }
      await this.operateurRepository.manager.transaction(async (manager) => {
        await manager.query('UPDATE transactions SET operateur = $1 WHERE LOWER(operateur) = LOWER($2)', [nom, ancien]);
        await manager.query('UPDATE sms_captures SET operateur = $1 WHERE LOWER(operateur) = LOWER($2)', [nom, ancien]);
      });
    }
  }

  async create(payload: CreateOperateurDto) {
    const existing = await this.operateurRepository.findByNom(payload.nom);
    if (existing) {
      throw new BadRequestException('Un opérateur avec ce nom existe déjà');
    }

    const entity = await this.operateurMapper.toEntity(payload);
    const operateur = this.operateurRepository.create({
      ...entity,
      active: payload.active ?? true,
    });

    return this.operateurRepository.save(operateur);
  }

  findAll() {
    return this.operateurRepository.find({ where: { active: true } });
  }

  findByNom(nom: string) {
    return this.operateurRepository.findByNom(ANCIENS_NOMS.get(nom?.trim().toLowerCase()) ?? nom);
  }

  findById(id: string) {
    return this.operateurRepository.findOne({ where: { trackingId: id } });
  }

  async update(id: string, payload: UpdateOperateurDto) {
    const operateur = await this.findById(id);
    if (!operateur) {
      throw new BadRequestException('Opérateur introuvable');
    }
    Object.assign(operateur, payload);
    return this.operateurRepository.save(operateur);
  }

  async remove(id: string) {
    const operateur = await this.findById(id);
    if (!operateur) {
      throw new BadRequestException('Opérateur introuvable');
    }
    return this.operateurRepository.remove(operateur);
  }
  
}
