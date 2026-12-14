import { Schema, model, type InferSchemaType } from 'mongoose';

const drawTicketSchema = new Schema(
    {
        drawId: {
            type: Schema.Types.ObjectId,
            ref: 'TicketDraw',
            required: true,
            index: true
        },
        code: {
            type: String,
            required: true,
            trim: true,
            uppercase: true,
            maxlength: 64
        },
        /* "in gioco": solo i biglietti in gioco concorrono all'estrazione.
         * Default NON in gioco: un biglietto importato non entra nel
         * sorteggio finché qualcuno (visitatore dalla pagina pubblica o
         * admin con "Metti in gioco") non lo ammette. Il default sicuro
         * evita di estrarre biglietti mai distribuiti. */
        inPlay: {
            type: Boolean,
            default: false
        },
        /* Valorizzato quando il biglietto viene estratto: non torna nel
         * sorteggio finché l'estrazione non viene azzerata. */
        drawnAt: {
            type: Date,
            default: null
        },
        /* Blocco del visitatore: il biglietto e' uscito da "Estrai tra tutti
         * i biglietti" (quindi anche senza essere stato ammesso al sorteggio).
         * La registrazione pubblica non puo' rimetterlo in gioco; solo un
         * admin con "Metti in gioco" azzera questo flag. */
        userLocked: {
            type: Boolean,
            default: false
        }
    },
    {
        timestamps: true,
        versionKey: false
    }
);

drawTicketSchema.index({ drawId: 1, code: 1 }, { unique: true });

export type DrawTicket = InferSchemaType<typeof drawTicketSchema>;
export const DrawTicketModel = model('DrawTicket', drawTicketSchema);
