import PartySocket from "partysocket";
import { TetrominoType } from "@/app/types/game.types";

let socket: PartySocket | null = null;

export const getSocket = (): PartySocket => {
  if (!socket) {
    socket = new PartySocket({
      host: process.env.NEXT_PUBLIC_PARTYKIT_HOST || "localhost:1999",
      room: "tetris-lobby",
    });
  }
  return socket;
};

export const connectSocket = (): PartySocket => {
  const s = getSocket();
  return s;
};

export const disconnectSocket = (): void => {
  if (socket) {
    socket.close();
    socket = null;
  }
};

// Type definitions for messages
export interface OpponentState {
  board: Array<Array<{ filled: boolean; color: string }>>;
  score: number;
  lines: number;
  level: number;
  gameOver: boolean;
  nickname: string; // Nickname of the player who sent this update
}

export interface GameUpdateData {
  type: string;
  roomId: string;
  board: Array<Array<{ filled: boolean; color: string }>>;
  score: number;
  lines: number;
  level: number;
  gameOver: boolean;
  nickname: string; // Nickname of the player sending this update
}

// Game start message with shared piece sequence
export interface GameStartData {
  type: 'game_start';
  roomId: string;
  opponent: string;
  playerNickname: string;
  startTime: number;
  pieceSequence: TetrominoType[]; // Shared piece sequence for multiplayer
}

// Rematch start message with new piece sequence
export interface RematchStartData {
  type: 'rematch_start';
  roomId: string;
  opponent: string;
  playerNickname: string;
  startTime: number;
  pieceSequence: TetrominoType[]; // New shared piece sequence for rematch
}

// Pieces extended message (when server generates more pieces)
export interface PiecesExtendedData {
  type: 'pieces_extended';
  newPieces: TetrominoType[];
  startIndex: number;
}

// Piece used message (client → server)
export interface PieceUsedData {
  type: 'piece_used';
  pieceIndex: number;
}
