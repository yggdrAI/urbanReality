import java.util.Scanner;

public class Mortgage {

    public static void main(String[] args) {
        int factorial = 1;
        Scanner sc = new Scanner(System.in);
        System.out.println("Enter n");
        int n = sc.nextInt();
        for (int i=1; i<=n; i++) {
            factorial = factorial * i;
            System.out.println("Factorial of " + n + " is: " + factorial);
        }
    }
}
