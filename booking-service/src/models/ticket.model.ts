import mongoose,{ Schema } from "mongoose";

const TicketSchema = new Schema(
  {
    bookingId: { type: String, required: true },
    seatNumber: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: ["CONFIRMED", "PENDING", "CANCELLED"],
    },
  },
  { timestamps: true }
);


export const Ticket = mongoose.model("Ticket", TicketSchema);
