import { Schema, model, type InferSchemaType } from 'mongoose';

/* Storico delle estrazioni: una riga per ogni biglietto estratto, con lo
 * scope da cui è uscito e l'esito (premio ritirato o no). È immutabile nel
 * senso che `resetDraw` non lo tocca: azzerare un'estrazione rimette in
 * gioco i biglietti, ma non cancella il fatto che quel codice ha vinto.
 * Il codice è denormalizzato sulla riga, così lo storico resta leggibile
 * anche se il biglietto viene poi eliminato dalla tiratura. */
const drawHistorySchema = new Schema(
    {
        drawId: {
            type: Schema.Types.ObjectId,
            ref: 'TicketDraw',
            required: true,
            index: true
        },
        ticketId: {
            type: Schema.Types.ObjectId,
            ref: 'DrawTicket',
            default: null
        },
        code: {
            type: String,
            required: true,
            trim: true,
            uppercase: true,
            maxlength: 64
        },
        scope: {
            type: String,
            enum: ['inPlay', 'all'],
            required: true
        },
        drawnAt: {
            type: Date,
            required: true
        },
        /* Valorizzato quando il premio viene ritirato (stessa azione che
         * nasconde il codice dalle pagine pubbliche); null = non ritirato. */
        claimedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
        versionKey: false
    }
);

drawHistorySchema.index({ drawId: 1, drawnAt: -1 });

export type DrawHistory = InferSchemaType<typeof drawHistorySchema>;
export const DrawHistoryModel = model('DrawHistory', drawHistorySchema);
