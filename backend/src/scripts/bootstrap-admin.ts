import * as argon2 from 'argon2';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { RoleModel } from '../models/role.model';
import { permissions } from '../models/std-permissions';
import { UserModel } from '../models/user.model';
import { UserRoleModel } from '../models/user-role.model';
import {
    isValidPassword,
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH
} from '../utils/password-policy';

/**
 * SEC-12 bootstrap: crea il primo platform-admin senza passare dalla
 * registrazione HTTP (che non assegna più ruoli né sessioni).
 *
 * Non distruttivo e idempotente, sicuro da eseguire anche su un database già
 * popolato (es. produzione):
 * - se esiste già almeno un'assegnazione platform-admin attiva, non scrive
 *   nulla e termina;
 * - non modifica mai un utente già presente: se l'indirizzo bootstrap esiste
 *   senza assegnazioni attive, segnala il caso e termina senza toccarlo;
 * - crea utente e assegnazione solo su un database senza platform-admin.
 */
const BOOTSTRAP_ADMIN_EMAIL = 'admin@streetfoodevents.test';

async function ensurePlatformAdminRole() {
    return RoleModel.findOneAndUpdate(
        { slug: 'platform-admin', scope: 'platform' },
        {
            $set: {
                name: 'Platform Admin',
                slug: 'platform-admin',
                scope: 'platform',
                description: 'Gestisce l’intera piattaforma e tutti gli eventi.',
                permissions: [...permissions],
                isSystem: true,
                isActive: true
            }
        },
        { new: true, upsert: true }
    );
}

async function run() {
    const passwordArg = process.argv.find(a => a.startsWith('--password=') || a.startsWith('-p='));
    const adminPassword = passwordArg?.split('=')[1] ?? process.env.ADMIN_PASSWORD;

    if (!adminPassword) {
        console.error('Usage: npm run bootstrap:admin -- --password=<password>');
        console.error('   or:  set ADMIN_PASSWORD=<password> environment variable');
        process.exit(1);
    }

    if (!isValidPassword(adminPassword)) {
        console.error(
            `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`
        );
        process.exit(1);
    }

    await connectDatabase();

    const platformAdminRole = await RoleModel.findOne({
        slug: 'platform-admin',
        scope: 'platform'
    });

    if (platformAdminRole) {
        const activeAssignments = await UserRoleModel.countDocuments({
            roleId: platformAdminRole._id,
            isActive: true
        });

        if (activeAssignments > 0) {
            console.log(
                `Esiste già un platform-admin (${activeAssignments} assegnazioni attive): nessuna modifica.`
            );
            return;
        }
    }

    const existingAdmin = await UserModel.findOne({ email: BOOTSTRAP_ADMIN_EMAIL });
    if (existingAdmin) {
        console.error(
            `L'utente ${BOOTSTRAP_ADMIN_EMAIL} esiste già ma non ha un'assegnazione platform-admin attiva.`
        );
        console.error(
            'Questo script non modifica utenti esistenti: assegnare il ruolo manualmente, ' +
            'oppure rimuovere l\'utente e rieseguire lo script.'
        );
        process.exitCode = 1;
        return;
    }

    const role = await ensurePlatformAdminRole();
    const passwordHash = await argon2.hash(adminPassword);

    const admin = await UserModel.create({
        firstName: 'Admin',
        lastName: 'System',
        email: BOOTSTRAP_ADMIN_EMAIL,
        phone: '+39 000 000 0000',
        passwordHash,
        isActive: true
    });

    await UserRoleModel.create({
        userId: admin._id,
        roleId: role._id,
        assignedBy: admin._id,
        isActive: true
    });

    console.log('Bootstrap admin creato:');
    console.log(`  Email:    ${BOOTSTRAP_ADMIN_EMAIL}`);
    console.log(`  ID:       ${admin._id.toString()}`);
    console.log('  Ruolo:    platform-admin');
}

void run()
    .catch((error) => {
        console.error('Bootstrap admin failed');
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await disconnectDatabase();
    });
