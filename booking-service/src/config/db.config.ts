import { connect } from "mongoose";

export const connectToDB = async () => {
  try {
    await connect("mongodb://localhost:27017/booking-service");
    console.log("Connected to MongoDB - booking-service");
  } catch (error) {
    console.error("Failed to connect to MongoDB - booking-service", error);
    throw error;
  }
};
