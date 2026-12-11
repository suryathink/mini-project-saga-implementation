import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { connectToRabbitMQ } from "./config/rabitmq.config.js";
import { connectToDB } from "./config/db.config.js";
import { Ticket } from "./models/ticket.model.js";

connectToDB()
  .then(() => {})
  .catch((err) => {
    console.error("Database connection error:", err);
    process.exit(1);
  });

const app = new Hono();
connectToRabbitMQ()
  .then(({ channel }) => {
    app.get("/book-status/:id", async (c) => {
      const bookingId = c.req.param("id");
      try {
        const ticket = await Ticket.findOne({ bookingId });
        if (ticket) {
          return c.json({ bookingId, status: ticket.status }, 200);
        } else {
          return c.json({ message: "Booking not found" }, 404);
        }
      } catch (error) {
        console.error("Error fetching booking status:", error);
        return c.json({ message: "Internal server error" }, 500);
      }
    });

    app.post("/book/:id", async (c) => {
      const bookingId = c.req.param("id");
      const { name } = await c.req.json();

      const id: string = bookingId;
      try {
        const bookingDetails = { id, name, status: "PENDING" };
        // Database operation
        // -? checking, tickets availability, reserving tickets
        const ticket = new Ticket({
          bookingId: bookingDetails.id,
          name: bookingDetails.name,
          seatNumber: Math.floor(Math.random() * 100) + 1,  
          status: "PENDING",
        });
        await ticket.save();
        console.log(`Booking created with ID: ${bookingDetails.id}`);

        // Push to payment queue

        await channel.sendToQueue(
          "paymentQueue",
          Buffer.from(JSON.stringify(bookingDetails)),
          {
            persistent: true,
          }
        );

        return c.json({ message: "Booking initiated", bookingDetails }, 202);
      } catch (error) {
        console.error("Error processing booking:", error);
        return c.json({ message: "Failed to process booking" }, 500);
      }
    });

    channel.consume("booking.compensationQueue", async (msg) => {
      if (msg) {
        const bookingDetails = JSON.parse(msg.content.toString());
        console.log(
          `Received compensation for booking ID: ${bookingDetails.id}`
        );
        // Handle compensation logic here, e.g., update booking status in DB
        const ticket = await Ticket.findOne({ bookingId: bookingDetails.id });
        if (ticket) {
          ticket.status = "CANCELLED";
          await ticket.save();
          console.log(
            `Booking with ID: ${bookingDetails.id} has been cancelled`
          );
          channel.ack(msg);
        }

        //HW- DEAD letter queue implement and use proper error handling
      }
    });

    channel.consume("book.successQueue", async (msg) => {
      if (msg) {
        const bookingDetails = JSON.parse(msg.content.toString());
        console.log(`Booking successful for booking ID: ${bookingDetails.id}`);
        // Handle success logic here, e.g., update booking status in DB
        const ticket = await Ticket.findOne({ bookingId: bookingDetails.id });
        if (ticket) {
          ticket.status = "CONFIRMED";
          await ticket.save();
          console.log(
            `Booking with ID: ${bookingDetails.id} has been confirmed`
          );
        }
        channel.ack(msg);
      }
    });

    serve(
      {
        fetch: app.fetch,
        port: 3000,
      },
      (info) => {
        console.log(`Server is running on http://localhost:${info.port}`);
      }
    );
  })
  .catch((error) => {
    console.error("Error connecting to RabbitMQ:", error);
  });
