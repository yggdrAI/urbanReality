import java.util.Scanner; // Capital 'S'

public class StringsLength {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        
        
        System.out.print("Enter array size: ");
        int size = sc.nextInt();
        
        String[] array = new String[size];
        int totLength = 0;

        for (int i = 0; i < size; i++) {
            System.out.print("Enter string " + (i + 1) + ": ");
            array[i] = sc.next();
            totLength += array[i].length();
        }

        System.out.println("Total length of all strings: " + totLength);
        
        sc.close(); // Good practice to close the scanner!
    }
}
