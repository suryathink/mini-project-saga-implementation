import { connect } from "amqplib";

export const connectToRabbitMQ = async () => {
  try {
    const connection = await connect("amqp://localhost");
    console.log("Connected to RabbitMQ");
    const channel = await connection.createChannel();

    return { connection, channel };
  } catch (error) {
    console.error("Failed to connect to RabbitMQ", error);
    throw error;
  }
};
