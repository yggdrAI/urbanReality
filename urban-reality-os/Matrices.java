import java.util.*;

public class Matrices {
    public static void main(String[] args) {
        int[][] matrix1 = { {1, 2, 3}, {4, 5, 6} };
        int[][] matrix2 = { {7, 8, 9}, {10, 11, 12} };
        int[][] result = {{0, 0, 0}, {0, 0, 0}};
        for (int i=0; i<matrix1.length; i++) {
            for (int j=0; j<matrix2.length; j++) {
                result[i][j] = mat[i][j] + mat2[i][j];
                System.out.println("sum of new matrix is" + result[i][j]);
            
            }
        }

    }

}
