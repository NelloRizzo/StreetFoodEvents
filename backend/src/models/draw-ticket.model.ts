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
        /* "in gioco": solo i biglietti in gioco concorrono all'estrazione. */
        inPlay: {
            type: Boolean,
            default: true
        },
        /* Valorizzato quando il biglietto viene estratto: non torna nel
         * sorteggio finché l'estrazione non viene azzerata. */
        drawnAt: {
            type: Date,
            default: null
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
