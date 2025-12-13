'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import {
  GameState,
  CurrentPiece,
  TetrominoType,
  PieceSequenceConfig,
} from '../types/game.types';
import { TETROMINOS, getRandomTetromino, rotateShape } from '../utils/tetrominos';
import {
  createEmptyBoard,
  isValidPosition,
  mergePieceToBoard,
  clearLines,
  calculateScore,
  calculateLevel,
  calculateSpeed,
  getStartPosition,
  tryRotate,
} from '../utils/gameHelpers';

const STORAGE_KEY = 'tetris-high-score';

// Get high score from localStorage
const getStoredHighScore = (): number => {
  if (typeof window === 'undefined') return 0;
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored ? parseInt(stored, 10) : 0;
};

// Save high score to localStorage
const saveHighScore = (score: number): void => {
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, score.toString());
  }
};

// Extended game state with piece index for multiplayer
interface ExtendedGameState extends GameState {
  pieceIndex: number; // Current position in the piece sequence (for multiplayer)
}

// Create initial game state - use 'T' as default to avoid hydration mismatch
// The actual random piece will be set on client-side mount
const createInitialState = (): ExtendedGameState => ({
  board: createEmptyBoard(),
  currentPiece: null,
  nextPiece: 'T',
  score: 0,
  lines: 0,
  level: 1,
  gameOver: false,
  isPaused: false,
  isPlaying: false,
  highScore: 0,
  pieceIndex: 0,
});

// Create a new piece from type
const createPiece = (type: TetrominoType): CurrentPiece => {
  const tetromino = TETROMINOS[type];
  return {
    type,
    shape: tetromino.shape.map(row => [...row]),
    color: tetromino.color,
    position: getStartPosition(tetromino.shape),
    rotation: 0,
  };
};

// Props for useGameLogic hook
interface UseGameLogicProps {
  pieceSequence?: PieceSequenceConfig; // Optional piece sequence for multiplayer
}

export const useGameLogic = (props?: UseGameLogicProps) => {
  const { pieceSequence } = props || {};

  const [gameState, setGameState] = useState<ExtendedGameState>(createInitialState);
  const gameLoopRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(0);
  const lockTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Store piece sequence in ref to avoid stale closures
  const pieceSequenceRef = useRef<TetrominoType[]>(pieceSequence?.sequence || []);
  const onPieceUsedRef = useRef(pieceSequence?.onPieceUsed);

  // Update refs when props change
  useEffect(() => {
    if (pieceSequence?.sequence) {
      pieceSequenceRef.current = pieceSequence.sequence;
    }
    onPieceUsedRef.current = pieceSequence?.onPieceUsed;
  }, [pieceSequence]);

  // Get next piece - from sequence if available, otherwise random
  const getNextPiece = useCallback((index: number): TetrominoType => {
    if (pieceSequenceRef.current.length > 0 && index < pieceSequenceRef.current.length) {
      return pieceSequenceRef.current[index];
    }
    return getRandomTetromino();
  }, []);

  // Load high score and set initial random piece on mount (client-side only)
  // Only for solo mode - multiplayer will set pieces from sequence
  useEffect(() => {
    const highScore = getStoredHighScore();
    // Only set random piece if not in multiplayer mode
    if (!pieceSequence?.sequence || pieceSequence.sequence.length === 0) {
      const nextPiece = getRandomTetromino();
      setGameState(prev => ({ ...prev, highScore, nextPiece }));
    } else {
      // Multiplayer mode - use first piece from sequence
      setGameState(prev => ({
        ...prev,
        highScore,
        nextPiece: pieceSequence.sequence[0] || 'T',
        pieceIndex: 0
      }));
    }
  }, [pieceSequence?.sequence]);

  // Spawn a new piece
  const spawnPiece = useCallback(() => {
    setGameState(prev => {
      const newPiece = createPiece(prev.nextPiece);

      // Get next piece from sequence or random
      const newPieceIndex = prev.pieceIndex + 1;
      const nextPiece = getNextPiece(newPieceIndex);

      // Notify server about piece usage (for multiplayer sequence management)
      if (onPieceUsedRef.current && pieceSequenceRef.current.length > 0) {
        onPieceUsedRef.current(newPieceIndex);
      }

      // Check if game is over - piece can't be placed at its spawn position
      if (!isValidPosition(prev.board, newPiece.shape, newPiece.position)) {
        const newHighScore = Math.max(prev.score, prev.highScore);
        if (prev.score > prev.highScore) {
          saveHighScore(prev.score);
        }
        return {
          ...prev,
          gameOver: true,
          isPlaying: false,
          currentPiece: null,
          highScore: newHighScore,
        };
      }

      return {
        ...prev,
        currentPiece: newPiece,
        nextPiece,
        pieceIndex: newPieceIndex,
      };
    });
  }, [getNextPiece]);

  // Lock the current piece and check for lines
  const lockPiece = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece) return prev;

      // Merge piece to board
      let newBoard = mergePieceToBoard(prev.board, prev.currentPiece);

      // Clear completed lines
      const { newBoard: clearedBoard, linesCleared } = clearLines(newBoard);

      // Calculate new score and level
      const newLines = prev.lines + linesCleared;
      const newLevel = calculateLevel(newLines);
      const scoreGain = calculateScore(linesCleared, prev.level);
      const newScore = prev.score + scoreGain;

      return {
        ...prev,
        board: clearedBoard,
        currentPiece: null,
        score: newScore,
        lines: newLines,
        level: newLevel,
      };
    });

    // Spawn new piece after locking
    setTimeout(spawnPiece, 0);
  }, [spawnPiece]);

  // Move piece down
  const moveDown = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) return prev;

      const newPosition = {
        x: prev.currentPiece.position.x,
        y: prev.currentPiece.position.y + 1,
      };

      if (isValidPosition(prev.board, prev.currentPiece.shape, newPosition)) {
        return {
          ...prev,
          currentPiece: {
            ...prev.currentPiece,
            position: newPosition,
          },
        };
      }

      return prev;
    });
  }, []);

  // Check if piece should lock (called after moveDown)
  const checkLock = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) {
        // Clear lock timer if game is paused or not playing
        if (lockTimerRef.current) {
          clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
        return prev;
      }

      const belowPosition = {
        x: prev.currentPiece.position.x,
        y: prev.currentPiece.position.y + 1,
      };

      if (!isValidPosition(prev.board, prev.currentPiece.shape, belowPosition)) {
        // Piece is touching ground - start lock delay if not already started
        if (!lockTimerRef.current) {
          // Lock delay = same as drop speed (based on level)
          const lockDelay = calculateSpeed(prev.level);
          lockTimerRef.current = setTimeout(() => {
            lockTimerRef.current = null;

            // After lock delay, check current state and decide what to do
            setGameState(current => {
              if (!current.currentPiece || current.isPaused || !current.isPlaying) {
                return current;
              }

              const canMoveDown = isValidPosition(
                current.board,
                current.currentPiece.shape,
                {
                  x: current.currentPiece.position.x,
                  y: current.currentPiece.position.y + 1,
                }
              );

              if (canMoveDown) {
                // Piece can move down - just move it and continue game
                return {
                  ...current,
                  currentPiece: {
                    ...current.currentPiece,
                    position: {
                      x: current.currentPiece.position.x,
                      y: current.currentPiece.position.y + 1,
                    },
                  },
                };
              } else {
                // Piece cannot move down - check if ALL filled blocks are above the board
                // Find the lowest (highest Y value) filled block
                let lowestBlockY = -Infinity;
                for (let y = 0; y < current.currentPiece.shape.length; y++) {
                  for (let x = 0; x < current.currentPiece.shape[y].length; x++) {
                    if (current.currentPiece.shape[y][x]) {
                      const blockY = current.currentPiece.position.y + y;
                      lowestBlockY = Math.max(lowestBlockY, blockY);
                    }
                  }
                }

                // Game over only if the LOWEST block is above the visible board
                const isAboveBoard = lowestBlockY < 0;

                if (isAboveBoard) {
                  // GAME OVER - piece is stuck completely above the visible board
                  const newHighScore = Math.max(current.score, current.highScore);
                  if (current.score > current.highScore) {
                    saveHighScore(current.score);
                  }
                  return {
                    ...current,
                    gameOver: true,
                    isPlaying: false,
                    currentPiece: null,
                    highScore: newHighScore,
                  };
                } else {
                  // Normal lock - at least part of the piece is on the visible board
                  // Lock the piece inline instead of calling lockPiece()
                  const newBoard = mergePieceToBoard(current.board, current.currentPiece);
                  const { newBoard: clearedBoard, linesCleared } = clearLines(newBoard);
                  const newLines = current.lines + linesCleared;
                  const newLevel = calculateLevel(newLines);
                  const scoreGain = calculateScore(linesCleared, current.level);
                  const newScore = current.score + scoreGain;

                  // Return locked state, then spawn new piece
                  setTimeout(spawnPiece, 0);

                  return {
                    ...current,
                    board: clearedBoard,
                    currentPiece: null,
                    score: newScore,
                    lines: newLines,
                    level: newLevel,
                  };
                }
              }
            });
          }, lockDelay);
        }
      } else {
        // Piece is not touching ground - cancel lock timer
        if (lockTimerRef.current) {
          clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
      }

      return prev;
    });
  }, [lockPiece]);

  // Move piece left
  const moveLeft = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) return prev;

      const newPosition = {
        x: prev.currentPiece.position.x - 1,
        y: prev.currentPiece.position.y,
      };

      if (isValidPosition(prev.board, prev.currentPiece.shape, newPosition)) {
        return {
          ...prev,
          currentPiece: {
            ...prev.currentPiece,
            position: newPosition,
          },
        };
      }

      return prev;
    });
    // After moving, recheck lock status (may cancel or restart timer)
    setTimeout(() => checkLock(), 0);
  }, [checkLock]);

  // Move piece right
  const moveRight = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) return prev;

      const newPosition = {
        x: prev.currentPiece.position.x + 1,
        y: prev.currentPiece.position.y,
      };

      if (isValidPosition(prev.board, prev.currentPiece.shape, newPosition)) {
        return {
          ...prev,
          currentPiece: {
            ...prev.currentPiece,
            position: newPosition,
          },
        };
      }

      return prev;
    });
    // After moving, recheck lock status (may cancel or restart timer)
    setTimeout(() => checkLock(), 0);
  }, [checkLock]);

  // Rotate piece
  const rotate = useCallback(() => {
    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) return prev;

      const rotatedShape = rotateShape(prev.currentPiece.shape);
      const newPosition = tryRotate(prev.board, prev.currentPiece, rotatedShape);

      if (newPosition) {
        return {
          ...prev,
          currentPiece: {
            ...prev.currentPiece,
            shape: rotatedShape,
            position: newPosition,
            rotation: (prev.currentPiece.rotation + 1) % 4,
          },
        };
      }

      return prev;
    });
    // After rotating, recheck lock status (may cancel or restart timer)
    setTimeout(() => checkLock(), 0);
  }, [checkLock]);

  // Hard drop
  const hardDrop = useCallback(() => {
    // Clear lock timer since we're locking immediately
    if (lockTimerRef.current) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    setGameState(prev => {
      if (!prev.currentPiece || prev.isPaused || !prev.isPlaying) return prev;

      let dropY = prev.currentPiece.position.y;
      while (
        isValidPosition(prev.board, prev.currentPiece.shape, {
          x: prev.currentPiece.position.x,
          y: dropY + 1,
        })
      ) {
        dropY++;
      }

      // Add score for hard drop (2 points per cell dropped)
      const dropDistance = dropY - prev.currentPiece.position.y;
      const dropScore = dropDistance * 2;

      return {
        ...prev,
        currentPiece: {
          ...prev.currentPiece,
          position: {
            ...prev.currentPiece.position,
            y: dropY,
          },
        },
        score: prev.score + dropScore,
      };
    });

    // Lock immediately after hard drop
    setTimeout(lockPiece, 0);
  }, [lockPiece]);

  // Soft drop (faster falling)
  const softDrop = useCallback(() => {
    moveDown();
    checkLock();
    // Add 1 point for soft drop
    setGameState(prev => ({
      ...prev,
      score: prev.score + 1,
    }));
  }, [moveDown, checkLock]);

  // Toggle pause
  const togglePause = useCallback(() => {
    setGameState(prev => {
      if (!prev.isPlaying || prev.gameOver) return prev;
      return {
        ...prev,
        isPaused: !prev.isPaused,
      };
    });
  }, []);

  // Start game
  const startGame = useCallback(() => {
    // Clear lock timer
    if (lockTimerRef.current) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }

    // Get first piece from sequence or random
    const firstPiece = getNextPiece(0);

    setGameState(prev => ({
      ...createInitialState(),
      highScore: prev.highScore,
      isPlaying: true,
      nextPiece: firstPiece,
      pieceIndex: 0,
    }));
    setTimeout(spawnPiece, 100);
  }, [spawnPiece, getNextPiece]);

  // End game (stop playing but keep state)
  const endGame = useCallback(() => {
    if (gameLoopRef.current) {
      clearInterval(gameLoopRef.current as unknown as NodeJS.Timeout);
      gameLoopRef.current = null;
    }
    // Clear lock timer
    if (lockTimerRef.current) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    setGameState(prev => ({
      ...prev,
      gameOver: true,
      isPlaying: false,
      currentPiece: null,
    }));
  }, []);

  // Reset game
  const resetGame = useCallback(() => {
    if (gameLoopRef.current) {
      cancelAnimationFrame(gameLoopRef.current);
    }
    // Clear lock timer
    if (lockTimerRef.current) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    setGameState(prev => ({
      ...createInitialState(),
      highScore: prev.highScore,
    }));
  }, []);

  // Game loop - use setInterval instead of RAF so it works even when tab is not focused
  useEffect(() => {
    if (!gameState.isPlaying || gameState.isPaused || gameState.gameOver) {
      if (gameLoopRef.current) {
        clearInterval(gameLoopRef.current as unknown as NodeJS.Timeout);
        gameLoopRef.current = null;
      }
      if (lockTimerRef.current) {
        clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
      return;
    }

    const speed = calculateSpeed(gameState.level);
    lastTickRef.current = Date.now();

    // Use setInterval with smaller tick to ensure smooth gameplay
    // Check on each interval if enough time has passed for next move
    const intervalId = setInterval(() => {
      const now = Date.now();
      if (now - lastTickRef.current >= speed) {
        moveDown();
        checkLock();
        lastTickRef.current = now;
      }
    }, Math.max(10, speed / 2)); // Check frequently but not too frequently

    gameLoopRef.current = intervalId as unknown as number;

    return () => {
      if (gameLoopRef.current) {
        clearInterval(gameLoopRef.current as unknown as NodeJS.Timeout);
        gameLoopRef.current = null;
      }
      if (lockTimerRef.current) {
        clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
      }
    };
  }, [gameState.isPlaying, gameState.isPaused, gameState.gameOver, gameState.level, moveDown, checkLock]);

  // Extend the piece sequence (called when server sends more pieces)
  const extendPieceSequence = useCallback((newPieces: TetrominoType[]) => {
    pieceSequenceRef.current = [...pieceSequenceRef.current, ...newPieces];
  }, []);

  // Update the piece sequence (for rematch with new sequence)
  const setPieceSequence = useCallback((newSequence: TetrominoType[]) => {
    pieceSequenceRef.current = newSequence;
    // Reset piece index and set first piece
    setGameState(prev => ({
      ...prev,
      pieceIndex: 0,
      nextPiece: newSequence[0] || 'T',
    }));
  }, []);

  return {
    gameState,
    actions: {
      moveLeft,
      moveRight,
      moveDown: softDrop,
      rotate,
      hardDrop,
      togglePause,
      startGame,
      resetGame,
      endGame,
    },
    // Multiplayer helpers
    extendPieceSequence,
    setPieceSequence,
  };
};
