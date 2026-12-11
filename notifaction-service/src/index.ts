import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { connectToRabbitMQ } from "./config/rabitmq.config.js";

const app = new Hono();

connectToRabbitMQ()
  .then(({ channel }) => {
    channel.consume("notificationQueue", async (msg) => {
      if (msg) {
        try {
          const notificationDetails = JSON.parse(msg.content.toString());
          console.log(
            `Sending notification for booking ID: ${notificationDetails.id}`
          );
          // Simulate notification sending logic here, e.g., email or SMS
          //email ko send krna hai, lets through nodemailer/resend, etc.

          channel.sendToQueue(
            "book.successQueue",
            Buffer.from(JSON.stringify(notificationDetails)),
            {
              persistent: true,
            }
          );

          channel.ack(msg);
        } catch (error) {
          console.error("Error processing notification:", error);

          channel.sendToQueue("payments.compensationQueue", msg.content, {
            persistent: true,
          });
        }
      }
    });

    serve(
      {
        fetch: app.fetch,
        port: 3002,
      },
      (info) => {
        console.log(`Server is running on http://localhost:${info.port}`);
      }
    );
  })
  .catch((error) => {
    console.error("Error connecting to RabbitMQ", error);
    process.exit(1);
  });
