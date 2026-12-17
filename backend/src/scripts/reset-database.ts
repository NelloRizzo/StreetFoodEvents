import { connectDatabase, disconnectDatabase } from '../config/database';
import { permissions } from '../models/std-permissions';
import { RoleModel } from '../models/role.model';
import { UserModel } from '../models/user.model';
import { UserRoleModel } from '../models/user-role.model';
import {
    isValidPassword,
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH
} from '../utils/password-policy';
import * as argon2 from 'argon2';
import mongoose from 'mongoose';

async function run() {
    const passwordArg = process.argv.find(a => a.startsWith('--password=') || a.startsWith('-p='));
    const adminPassword = passwordArg?.split('=')[1] ?? process.env.ADMIN_PASSWORD;

    if (!adminPassword) {
        console.error('Usage: npm run reset:database -- --password=<password>');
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

    const db = mongoose.connection.db;
    if (!db) {
        throw new Error('Database connection not available');
    }

    const collections = await db.listCollections().toArray();
    for (const col of collections) {
        await db.dropCollection(col.name);
    }

    const passwordHash = await argon2.hash(adminPassword);

    const admin = await UserModel.create({
        firstName: 'Admin',
        lastName: 'System',
        email: 'admin@streetfoodevents.test',
        phone: '+39 000 000 0000',
        passwordHash,
        isActive: true,
    });

    // SEC-12: il reset riparte da un database vuoto (nessun utente preesistente
    // viene toccato), quindi l'admin appena creato riceve subito il ruolo
    // platform-admin — è il sostituto dello script del bootstrap HTTP rimosso.
    const platformAdminRole = await RoleModel.findOneAndUpdate(
        { slug: 'platform-admin', scope: 'platform' },
        {
            $set: {
                name: 'Platform Admin',
                slug: 'platform-admin',
                scope: 'platform',
                description: 'Gestisce l’intera piattaforma e tutti gli eventi.',
                permissions: [...permissions],
                isSystem: true,
                isActive: true,
            },
        },
        { new: true, upsert: true },
    );

    await UserRoleModel.create({
        userId: admin._id,
        roleId: platformAdminRole._id,
        assignedBy: admin._id,
        isActive: true,
    });

    console.log('Database reset successfully');
    console.log('');
    console.log('Admin user created:');
    console.log('  Email:    admin@streetfoodevents.test');
    console.log('  Password: ' + adminPassword);
    console.log('  ID:       ' + admin._id.toString());
    console.log('  Ruolo:    platform-admin');
}

void run()
    .catch((error) => {
        console.error('Database reset failed');
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await disconnectDatabase();
    });
