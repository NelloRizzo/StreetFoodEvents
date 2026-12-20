import { Schema, model, type InferSchemaType } from 'mongoose';

const ticketDrawSchema = new Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 160
        },
        date: {
            type: Date,
            default: null
        },
        isActive: {
            type: Boolean,
            default: false
        },
        /* Snapshot dell'ultimo biglietto estratto: la slideshow pubblica non
         * deve fare join sulla collezione dei biglietti (e non deve vedere
         * l'elenco completo, che resta riservato all'admin). */
        drawnTicketId: {
            type: Schema.Types.ObjectId,
            ref: 'DrawTicket',
            default: null
        },
        drawnTicketCode: {
            type: String,
            trim: true,
            default: null
        },
        drawnAt: {
            type: Date,
            default: null
        },
        /* Da dove e' uscito l'ultimo biglietto: solo fra quelli in gioco
         * ('inPlay') oppure fra tutti ('all'). Lo snapshot serve alla
         * slideshow e al pannello admin per dire "estratto tra tutti". */
        drawnScope: {
            type: String,
            enum: ['inPlay', 'all'],
            default: null
        },
        /* Quando il premio dell'ultimo estratto è stato ritirato (il
         * visitatore si è presentato col cartoncino): da quel momento le
         * pagine pubbliche non mostrano più il codice, anche se lo snapshot
         * resta nel pannello admin finché non arriva un'altra estrazione. */
        drawnClaimedAt: {
            type: Date,
            default: null
        },
        /* Fase dell'estrazione intermedia (biglietti in gioco):
         * - registration: il pubblico puo' registrare il proprio biglietto
         *   (/lotteria, QR in slideshow) e la registrazione e' aperta;
         * - draw: registrazione chiusa, si attende/si esegue l'estrazione.
         * Attivabile piu' volte dall'admin. Default 'draw' = come prima
         * (le estrazioni esistenti non riaprono la registrazione). */
        phase: {
            type: String,
            enum: ['registration', 'draw'],
            default: 'draw'
        }
    },
    {
        timestamps: true,
        versionKey: false
    }
);

export type TicketDraw = InferSchemaType<typeof ticketDrawSchema>;
export const TicketDrawModel = model('TicketDraw', ticketDrawSchema);
