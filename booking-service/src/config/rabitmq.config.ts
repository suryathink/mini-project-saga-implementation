import { connect } from "amqplib";

export const connectToRabbitMQ = async () => {
  try {
    const connection = await connect("amqp://localhost");
    console.log("Connected to RabbitMQ");
    const channel = await connection.createChannel();

    //creating queues
    await channel.assertQueue("paymentQueue", { durable: true });
    await channel.assertQueue("booking.compensationQueue", { durable: true });
    await channel.assertQueue("book.successQueue", { durable: true });

    return { connection, channel };
  } catch (error) {
    console.error("Failed to connect to RabbitMQ", error);
    throw error;
  }
};
