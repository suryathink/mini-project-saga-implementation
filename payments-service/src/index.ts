import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { connectToRabbitMQ } from "./config/rabitmq.config.js";

const app = new Hono();

connectToRabbitMQ()
  .then(({ channel }) => {
    channel.consume("paymentQueue", async (msg) => {
      if (msg) {
        const paymentDetails = JSON.parse(msg.content.toString());
        console.log(`Processing payment for booking ID: ${paymentDetails.id}`);

        //simulate payment process or db query
        // Simulated outcome: set PAYMENT_SUCCESS=true to take the success path
        const paymentSuccess = process.env.PAYMENT_SUCCESS === "true";

        if (paymentSuccess) {
          console.log(
            `Payment successful for booking ID: ${paymentDetails.id}`
          );
          // notification queue push
          await channel.sendToQueue(
            "notificationQueue",
            Buffer.from(JSON.stringify(paymentDetails)),
            {
              persistent: true,
            }
          );
        } else {
          console.log(`Payment failed for booking ID: ${paymentDetails.id}`);
          // push to compensation queue
          await channel.sendToQueue(
            "booking.compensationQueue",
            Buffer.from(JSON.stringify(paymentDetails)),
            {
              persistent: true,
            }
          );
        }
        channel.ack(msg);
      }
    });

    channel.consume("payments.compensationQueue", async (msg) => {
      if (msg) {
        const paymentDetails = JSON.parse(msg.content.toString());
        console.log(
          `Received compensation for payment of booking ID: ${paymentDetails.id}`
        );
        // Handle compensation logic here, e.g., refund process

        channel.sendToQueue(
          "booking.compensationQueue",
          Buffer.from(JSON.stringify(paymentDetails)),
          {
            persistent: true,
          }
        );

        channel.ack(msg);
      }
    });
    serve(
      {
        fetch: app.fetch,
        port: 3001,
      },
      (info) => {
        console.log(`Server is running on http://localhost:${info.port}`);
      }
    );
  })
  .catch((error) => {
    console.error("Error connecting to RabbitMQ", error);
  });
